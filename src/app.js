import { POLL, parseReply, parseDtcs } from './pids.js';
import { createAlertEngine } from './alerts.js';
import { connectCx, knownCx } from './obd.js';
import { openStore } from './store.js';
import { closeTrip, uploadPending } from './sync.js';
import { simulateDrive } from './sim.js';
import { summarizeTrip } from './trip.js';
import { detectDrift } from './drift.js';
import { liveInsights, tripDebrief, typicalOf } from './insights.js';
import { initTrends } from './trends.js';

const P = { temp: 'M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z', drop: 'M12 2.7s7 7.2 7 12a7 7 0 0 1-14 0c0-4.8 7-12 7-12z',
  bolt: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z', gauge: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 12l4-4', warn: 'M12 3L2 21h20L12 3zM12 10v5M12 18h.01' };
const ICON = { atf: P.temp, coolant: P.temp, fuel: P.drop, power: P.bolt, mpg: P.gauge, idle: P.gauge, codes: P.warn };
// Which reading to trace beside each finding
// [reading, smallest vertical span] so ordinary noise is not blown up into drama
const TRACE = { atf: [(s) => s.atfF, 30], coolant: [(s) => s.coolantF, 30], power: [(s) => s.volts, 2], fuel: [(s) => (s.stft1 == null || s.ltft1 == null ? null : s.stft1 + s.ltft1), 20], idle: [(s) => s.rpm, 400] };
function spark(samples, [fn, span]) {
  const v = samples.slice(-300).map(fn).filter((x) => x != null);
  if (v.length < 10) return '';
  const lo = Math.min(...v), hi = Math.max(...v), r = Math.max(hi - lo, span), mid = (hi + lo) / 2;
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * 76).toFixed(1)} ${(15 - ((x - mid) / r) * 24).toFixed(1)}`).join('');
  return `<svg class="spark" viewBox="0 0 76 30" aria-hidden="true"><path d="${d}"/></svg>`;
}

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const DEMO = q.has('demo') || q.has('faults');
const LEVELS = ['watch', 'alert', 'critical'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const guard = (fn) => { try { return fn(); } catch { return null; } }; // localStorage / audio can throw in private windows
const END_AFTER_MS = 45000; // engine off this long after running = trip over

let store, link, run = null, busy = false, demoTrips = [], trends, lastTrip = null;
const loadCfg = () => ({ repo: '4runner-data', ...JSON.parse(guard(() => localStorage.getItem('monitor.github')) || '{}') });
const setLink = (text, s = 'off') => { $('link').textContent = text; $('link').dataset.s = s; };

// What a normal trip looks like for this truck, from every trip we know about (this phone plus the cached repo copy).
async function history() {
  const all = new Map();
  for (const s of [...Object.values(guard(() => JSON.parse(localStorage.getItem('monitor.cache') || '{}')) || {}), ...(await store.listTrips()).map((t) => t.summary), ...demoTrips]) all.set(s.id, s);
  return [...all.values()];
}

// ---- alerts: banner + chime ----
let audio, chimeTimer = null;
const chime = () => guard(() => {
  if (q.has('mute')) return; // dev flag for silent demo testing
  audio ||= new AudioContext();
  const o = audio.createOscillator(), g = audio.createGain();
  o.connect(g); g.connect(audio.destination); o.frequency.value = 880; g.gain.value = 0.3;
  o.start(); o.stop(audio.currentTime + 0.25);
});

function showAlerts(active, st) {
  const fresh = active.filter((a) => !st.acked.has(a.id));
  for (const id of [...st.acked]) if (!active.some((a) => a.id === id)) st.acked.delete(id);
  const top = fresh.sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level))[0];
  $('banner').classList.toggle('hidden', !top);
  if (top) { $('banner').dataset.level = top.level; $('bannerText').textContent = top.message; }
  for (const a of fresh) if (!st.chimed.has(a.id)) { st.chimed.add(a.id); chime(); }
  for (const id of [...st.chimed]) if (!active.some((a) => a.id === id)) st.chimed.delete(id);
  const loud = top && top.level !== 'watch';
  if (loud && !chimeTimer) chimeTimer = setInterval(chime, 2000); // repeats until acknowledged
  if (!loud && chimeTimer) { clearInterval(chimeTimer); chimeTimer = null; }
}
$('ack').onclick = () => { if (run) { for (const a of run.active) run.acked.add(a.id); showAlerts(run.active, run); } };

// ---- live view ----
const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
function render(r) {
  const full = liveInsights(r.samples, r.typical), s = r.samples.at(-1);
  const ins = { ...full, items: full.level === 'good' ? full.items : full.items.slice(1) }; // the headline already states the top item
  $('vText').textContent = ins.text; $('vDetail').textContent = ins.detail;
  $('clock').textContent = mmss(s.t - r.samples[0].t); $('miles').textContent = `${r.miles.toFixed(1)} mi`;
  document.body.dataset.level = ins.level;
  $('insights').innerHTML = ins.items.map((i) => `<div class="row2" data-level="${i.level}"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[i.tag] ?? P.gauge}"/></svg></span><div><h3></h3><p></p></div>${TRACE[i.tag] ? spark(r.samples, TRACE[i.tag]) : '<span></span>'}</div>`).join('');
  $('insights').querySelectorAll('.row2').forEach((n, i) => { n.querySelector('h3').textContent = ins.items[i].title; n.querySelector('p').textContent = ins.items[i].detail; });
}

function setIdle(on) {
  $('live').classList.toggle('hidden', on); $('idle').classList.toggle('hidden', !on);
  $('banner').classList.add('hidden');
}

async function showDebrief() {
  if (!lastTrip) return;
  const hist = await history(), rep = tripDebrief(lastTrip, typicalOf(hist.filter((t) => t.id !== lastTrip.id)), detectDrift(hist));
  document.body.dataset.level = rep.ok ? 'good' : 'watch';
  $('idleTitle').textContent = rep.ok ? 'That was a clean trip.' : 'Something to look at.';
  $('idleText').textContent = `${lastTrip.miles} miles, saved. Start the truck for the next one.`;
  $('debrief').innerHTML = rep.lines.map((l) => `<li data-level="${l.level}"></li>`).join('');
  $('debrief').querySelectorAll('li').forEach((n, i) => { n.textContent = rep.lines[i].text; });
}

// ---- trip lifecycle: starts on connect, ends when the engine stops or the adapter drops ----
async function startRun(demo) {
  run = { demo, id: null, engine: createAlertEngine(), seen: new Map(), acked: new Set(), chimed: new Set(), active: [], samples: [], miles: 0, quietSince: null, ran: false, stop: false, typical: typicalOf(await history()) };
  setIdle(false);
  navigator.wakeLock?.request('screen').catch(() => {});
  return run;
}

function onSample(r, s) {
  r.id ||= new Date(s.t).toISOString();
  const prev = r.samples.at(-1);
  if (prev) r.miles += ((prev.mph ?? 0) * (s.t - prev.t)) / 3600000;
  r.samples.push(s);
  if (!r.demo) store.addSample(r.id, s);
  r.active = r.engine.update(s);
  for (const a of r.active) r.seen.set(a.id, a);
  render(r); showAlerts(r.active, r);
  if (s.rpm > 400) { r.ran = true; r.quietSince = null; } else if (r.ran) r.quietSince ??= s.t;
  return r.ran && r.quietSince != null && s.t - r.quietSince > END_AFTER_MS;
}

async function endTrip(r) {
  if (!r || r.stop) return;
  r.stop = true; if (run === r) run = null;
  if (chimeTimer) { clearInterval(chimeTimer); chimeTimer = null; }
  guard(() => link?.close()); link = null;
  setLink('Waiting for adapter');
  const seen = [...r.seen.values()];
  if (r.demo) { if (r.samples.length > 1) { lastTrip = summarizeTrip(r.samples, seen); demoTrips.push(lastTrip); } }
  else lastTrip = (await closeTrip(store, r.id, seen))?.summary ?? null;
  setIdle(true); await showDebrief();
  if (!r.demo) uploadNow();
  trends.refresh();
}

async function uploadNow() {
  const cfg = loadCfg();
  if (!cfg.token || !cfg.owner) return;
  const { uploaded, failed } = await uploadPending(store, cfg);
  $('msg').textContent = failed ? `${failed} trip(s) waiting for signal to upload.` : uploaded ? 'Trip uploaded.' : '';
}

async function demoDrive() {
  const r = await startRun(true), speed = Number(q.get('speed')) || 1;
  setLink('Demo', 'busy');
  for (const s of simulateDrive({ durationS: Number(q.get('dur')) || 1200, faults: (q.get('faults') || '').split(',').filter(Boolean) })) {
    if (r.stop) return;
    onSample(r, s); await sleep(1000 / speed);
  }
  endTrip(r);
}

async function drive(device) {
  busy = true; setLink('Connecting...', 'busy'); $('msg').textContent = '';
  const l = await connectCx(device).catch((e) => { if (!device) $('msg').textContent = `Could not connect: ${e.message}`; return null; });
  if (!l) { busy = false; setLink('Waiting for adapter'); return; }
  link = l;
  const r = await startRun(false); busy = false;
  setLink('Live', 'live');
  l.onDisconnect(() => endTrip(r));
  let dtcs = null, lastDtc = -Infinity;
  while (!r.stop) {
    const t0 = Date.now(), s = { t: t0 };
    for (const p of POLL) {
      if (r.stop) return;
      s[p.key] = p.parse(parseReply(await l.request(p.header, p.cmd)));
    }
    if (t0 - lastDtc > 300000) { dtcs = parseDtcs(await l.request('7E0', '03')) ?? dtcs; lastDtc = t0; }
    s.dtcs = dtcs;
    if (r.stop) return;
    if (onSample(r, s)) return endTrip(r);
    await sleep(Math.max(0, 1000 - (Date.now() - t0)));
  }
}

$('connect').onclick = () => { chime(); drive(null); }; // the tap also unlocks audio on iOS
$('demo').onclick = () => { audio ||= guard(() => new AudioContext()); demoDrive(); };
// If the browser remembers the adapter, reconnect on its own whenever the truck is on.
(async function autoConnect() {
  for (;;) {
    if (!run && !busy && document.visibilityState === 'visible') { const d = await knownCx(); if (d) await drive(d); }
    await sleep(10000);
  }
})();

// ---- settings and tabs ----
$('settings').onclick = () => { const c = loadCfg(); $('owner').value = c.owner || ''; $('token').value = c.token || ''; $('dlg').showModal(); };
$('dlg').onclose = () => {
  if ($('dlg').returnValue !== 'save') return;
  guard(() => localStorage.setItem('monitor.github', JSON.stringify({ owner: $('owner').value.trim(), repo: '4runner-data', token: $('token').value.trim() })));
  uploadNow(); trends.refresh();
};
function showTab(name) {
  $('drive').classList.toggle('hidden', name !== 'drive'); $('trends').classList.toggle('hidden', name !== 'trends');
  $('tabDrive').classList.toggle('on', name === 'drive'); $('tabTrends').classList.toggle('on', name === 'trends');
  if (name === 'trends') trends.refresh();
}
$('tabDrive').onclick = () => showTab('drive'); $('tabTrends').onclick = () => showTab('trends');

// Dev only: 20 fake trips with an ATF shift after the 10th (demo mode; never stored or uploaded)
function fakeHistory() {
  const base = summarizeTrip(simulateDrive({ durationS: 1200 }), []);
  demoTrips = Array.from({ length: 20 }, (_, i) => ({ ...base, id: new Date(Date.now() - (20 - i) * 864e5).toISOString(),
    cruiseAtfDeltaF: base.cruiseAtfDeltaF + (i >= 10 ? 13 : 0) + Math.sin(i * 3), peakCoolantF: base.peakCoolantF + Math.cos(i),
    keyOnVolts: base.keyOnVolts + 0.02 * Math.sin(i), mpg: base.mpg + Math.sin(i) }));
}

(async () => {
  $('boot').remove(); $('idle').classList.remove('hidden');
  store = await openStore();
  trends = initTrends({ store, loadCfg, demoTrips: () => demoTrips });
  if (DEMO && q.has('history')) fakeHistory();
  for (const id of await store.orphanTripIds()) await closeTrip(store, id, []); // tab died mid-drive: summarize what was saved
  uploadNow();
  if (!navigator.bluetooth && !DEMO) { showTab('trends'); $('connect').classList.add('hidden'); } // desktop: analysis first
  if (DEMO) demoDrive();
})();
