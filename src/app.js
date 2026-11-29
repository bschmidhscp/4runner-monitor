import { POLL, ODOMETER, parseReply, parseDtcs } from './pids.js';
import { createAlertEngine } from './alerts.js';
import { connectCx, knownCx } from './obd.js';
import { openStore } from './store.js';
import { closeTrip, uploadPending, loadService, saveService } from './sync.js';
import { simulateDrive } from './sim.js';
import { summarizeTrip } from './trip.js';
import { analyze } from './analysis.js';
import { liveInsights, tripDebrief, typicalOf } from './insights.js';
import { initTrends } from './trends.js';
import { mergeLogs, schedule, odometer, milesPerWeek } from './maintenance.js';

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
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Text that changes re-enters with a short rise, so a new verdict reads as an event, not a flicker.
const swapText = (el, text) => { if (el.textContent === text) return; el.textContent = text; if (REDUCE) return; el.classList.remove('swap-in'); void el.offsetWidth; el.classList.add('swap-in'); };
// Numbers glide to their new value (150 ms response, no overshoot) instead of jumping.
function tween(node, to, d, sign) {
  const fmt = (v) => (sign && v > 0 ? '+' : '') + v.toFixed(d), from = node._v;
  node._v = to; cancelAnimationFrame(node._r);
  if (from == null || REDUCE) { node.nodeValue = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const p = Math.min(1, (t - t0) / 450), e = 1 - (1 - p) ** 3; node.nodeValue = fmt(from + (to - from) * e); if (p < 1) node._r = requestAnimationFrame(step); };
  node._r = requestAnimationFrame(step);
}
const END_AFTER_MS = 45000; // engine off this long after running = trip over

let store, link, run = null, busy = false, demoTrips = [], trends, lastTrip = null;
const loadCfg = () => ({ repo: '4runner-data', ...JSON.parse(guard(() => localStorage.getItem('monitor.github')) || '{}') });

// ---- service record: kept on this device and in the private data repo (never in the public code) ----
let svc = JSON.parse(guard(() => localStorage.getItem('monitor.service')) || 'null') ?? { entries: [] }, demoSvc = null;
const currentService = () => (demoTrips.length || DEMO ? (demoSvc ??= demoService()) : svc);
const saveLocalService = () => guard(() => localStorage.setItem('monitor.service', JSON.stringify(svc)));
async function syncService() {
  const cfg = loadCfg();
  if (!cfg.token || !cfg.owner) return;
  try {
    const remote = await loadService(cfg), merged = mergeLogs(svc, remote.log);
    svc = merged; saveLocalService();
    if (JSON.stringify(merged) !== JSON.stringify(mergeLogs(remote.log, null))) await saveService(cfg, merged, remote.sha);
  } catch (e) { $('msg').textContent = `Service record not synced (${e.message}). It is saved on this device.`; }
}
async function addService(entry) {
  const e = { ...entry, id: `${entry.date}-${Math.random().toString(36).slice(2, 8)}`, updated: new Date().toISOString() };
  if (demoTrips.length || DEMO) { currentService().entries.unshift(e); return; } // demo edits stay in memory
  svc.entries.unshift(e); saveLocalService(); await syncService(); showService();
}
// What is due, for the idle Drive card.
async function maintenanceDue() {
  const log = currentService(), trips = await history(), odo = odometer(log.entries, trips, log.reading);
  if (!log.entries?.length) return []; // nothing to go on yet: say nothing rather than list every item as unrecorded
  return schedule(log.entries, odo, Date.now(), milesPerWeek(log.entries, trips)).filter((m) => ['overdue', 'unknown', 'soon'].includes(m.status)).slice(0, 3)
    .map((m) => ({ level: m.status === 'soon' ? 'info' : 'watch', text: `${m.label}${m.status === 'unknown' ? '' : m.status === 'overdue' ? ' is overdue' : ' is due soon'}. ${m.text}` }));
}
async function showService() {
  if (lastTrip) return showDebrief(); // the debrief already includes it
  const lines = await maintenanceDue();
  $('debrief').innerHTML = lines.map((l) => `<li data-level="${l.level}"></li>`).join('');
  $('debrief').querySelectorAll('li').forEach((n, i) => { n.textContent = lines[i].text; });
}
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
const CHIP = { good: 'Normal', info: 'Heads up', watch: 'Watch', alert: 'Alert' };
const ALERT_NAME = { atf: 'Trans fluid', coolant: 'Coolant', charge: 'Charging', battery: 'Battery', trim: 'Fuel trim', idle: 'Idle', mil: 'Check engine' };

// Flighty-style journey: a rail that fills as the trip goes, with a node for each thing that happened.
function journey(r) {
  const t0 = r.samples[0].t, now = r.samples.at(-1).t, span = Math.max(now - t0, 480000), pc = (t) => `${(((t - t0) / span) * 100).toFixed(2)}%`;
  const started = r.samples.find((x) => x.rpm > 400), warm = r.samples.find((x) => x.coolantF >= 190);
  const nodes = [{ t: started?.t ?? t0, label: 'Start', level: 'good' }];
  if (warm) nodes.push({ t: warm.t, label: `Warm ${mmss(warm.t - t0)}`, level: 'good' });
  for (const [id, t] of r.alertAt) nodes.push({ t, label: ALERT_NAME[id.split('-')[0]] ?? id, level: id.endsWith('watch') ? 'watch' : 'alert' });
  $('journey').innerHTML = `<i class="rail"></i><i class="done" style="width:${pc(now)}"></i>` +
    nodes.map((n) => `<b class="node on" data-level="${n.level}" style="left:${pc(n.t)}"></b><span class="lab" style="left:${pc(n.t)}">${n.label}</span>`).join('') + `<b class="node now" style="left:${pc(now)}"></b>`;
}

// Headroom to the limit, with the current climb drawn forward as a dashed tail.
function room(m) {
  const pc = (x) => Math.max(0, Math.min(100, ((x - m.lo) / (m.hi - m.lo)) * 100)), v = pc(m.v), tail = m.slope > 0.3 ? pc(m.v + m.slope * 10) : null;
  return `<div class="room" role="img" aria-label="Headroom to the temperature limits"><i class="fill" style="width:${v}%"></i>${tail != null ? `<i class="proj" style="left:${v}%;width:${tail - v}%"></i>` : ''}${m.marks.map((x, i) => `<b class="mk${i ? ' hi' : ''}" style="left:${pc(x)}%"></b>`).join('')}</div>`;
}

function render(r) {
  const full = liveInsights(r.samples, r.typical), s = r.samples.at(-1);
  const ins = { ...full, items: full.level === 'good' ? full.items : full.items.slice(1) }; // the headline already states the top item
  $('verdict').dataset.level = ins.level; $('vChip').textContent = CHIP[ins.level];
  swapText($('vText'), ins.text); swapText($('vDetail'), ins.detail);
  $('clock').textContent = mmss(s.t - r.samples[0].t); $('miles').textContent = `${r.miles.toFixed(1)} mi`;
  journey(r);
  $('insights').innerHTML = ins.items.map((i) => `<div class="row2" data-level="${i.level}"><i class="st"></i><div><h3></h3><p></p>${i.meta ? room(i.meta) : ''}</div>${TRACE[i.tag] ? spark(r.samples, TRACE[i.tag]) : '<span></span>'}</div>`).join('');
  $('insights').querySelectorAll('.row2').forEach((n, i) => { n.querySelector('h3').textContent = ins.items[i].title; n.querySelector('p').textContent = ins.items[i].detail; });
  paintTruck(s, full.items);
}

// The four callouts on the truck drawing: value from the latest sample, tint from the worst finding for that system.
const SYSTEMS = {
  engine: { tags: ['coolant', 'idle', 'codes'], val: (s) => (s.coolantF == null ? null : { n: s.coolantF, d: 0, u: '°F' }) },
  fuel: { tags: ['fuel'], val: (s) => (s.stft1 == null || s.ltft1 == null || s.stft2 == null || s.ltft2 == null ? null : { n: (s.stft1 + s.ltft1 + s.stft2 + s.ltft2) / 2, d: 1, u: '%', sign: true }) },
  atf: { tags: ['atf'], val: (s) => (s.atfF == null ? null : { n: s.atfF, d: 0, u: '°F' }) },
  power: { tags: ['power'], val: (s) => (s.volts == null ? null : { n: s.volts, d: 1, u: 'V' }) },
};
const RANK = { good: 0, info: 1, watch: 2, alert: 3 };
function paintTruck(s, items) {
  for (const [k, sys] of Object.entries(SYSTEMS)) {
    const v = s && sys.val(s), mine = items.filter((i) => sys.tags.includes(i.tag));
    const level = !v ? '' : mine.length ? mine.reduce((a, i) => (RANK[i.level] > RANK[a] ? i.level : a), 'good') : 'good';
    document.querySelectorAll(`[data-sys="${k}"]`).forEach((n) => { if (level) n.dataset.level = level; else delete n.dataset.level; });
    const b = document.querySelector(`.call[data-sys="${k}"] b`);
    if (b.childNodes.length !== 2) { b.textContent = ''; b.append(document.createTextNode('--'), document.createElement('small')); }
    const [num, unit] = b.childNodes;
    if (v) { tween(num, v.n, v.d, v.sign); unit.textContent = v.u; } else { num.nodeValue = '--'; num._v = null; unit.textContent = ''; }
  }
}

function setIdle(on) {
  $('live').classList.toggle('hidden', on); $('idle').classList.toggle('hidden', !on);
  $('banner').classList.add('hidden');
}

async function showDebrief() {
  if (!lastTrip) return;
  const hist = await history(), rep = tripDebrief(lastTrip, typicalOf(hist.filter((t) => t.id !== lastTrip.id)), analyze(hist).items.filter((i) => i.worse).map((i) => ({ message: `${i.title}. ${i.detail}` })));
  $('idleCard').dataset.level = rep.ok ? 'good' : 'watch'; $('idleChip').textContent = rep.ok ? 'Clean trip' : 'Look at this';
  swapText($('idleTitle'), rep.ok ? 'A clean trip' : 'Something to look at');
  $('idleText').textContent = `${lastTrip.miles} miles, saved. Start the truck for the next one.`;
  const lines = [...rep.lines, ...(await maintenanceDue())];
  $('debrief').innerHTML = lines.map((l) => `<li data-level="${l.level}"></li>`).join('');
  $('debrief').querySelectorAll('li').forEach((n, i) => { n.textContent = lines[i].text; });
}

// ---- trip lifecycle: starts on connect, ends when the engine stops or the adapter drops ----
async function startRun(demo) {
  run = { demo, id: null, engine: createAlertEngine(), seen: new Map(), acked: new Set(), chimed: new Set(), active: [], samples: [], miles: 0, quietSince: null, ran: false, stop: false, alertAt: new Map(), typical: typicalOf(await history()) };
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
  for (const a of r.active) { if (!r.seen.has(a.id)) r.alertAt.set(a.id, s.t); r.seen.set(a.id, a); }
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
  setIdle(true); paintTruck(null, []); await showDebrief();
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
  const odo = ODOMETER.parse(parseReply(await l.request(ODOMETER.header, ODOMETER.cmd))); // not every ECU answers; then the log carries the estimate
  if (odo) { svc.reading = { miles: odo, t: Date.now() }; saveLocalService(); }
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
  uploadNow(); syncService().then(() => { showService(); trends.refresh(); });
};
function showTab(name, animate = true) {
  const swap = () => {
    $('drive').classList.toggle('hidden', name !== 'drive'); $('trends').classList.toggle('hidden', name !== 'trends');
    $('tabDrive').classList.toggle('on', name === 'drive'); $('tabTrends').classList.toggle('on', name === 'trends');
    if (name === 'trends') { trends.refresh(); $('trends').classList.add('enter'); setTimeout(() => $('trends').classList.remove('enter'), 1600); }
  };
  if (!animate || !document.startViewTransition || REDUCE || document.visibilityState !== 'visible') return swap(); // first paint lands on its screen, no cross-fade
  const vt = document.startViewTransition(swap);
  vt.ready.catch(() => {}); vt.finished.catch(() => {}); // an aborted transition (tab hidden mid-swap) is harmless; the swap still ran
}
$('tabDrive').onclick = () => showTab('drive'); $('tabTrends').onclick = () => showTab('trends');

// Dev only: 28 fake trips over 12 weeks. Air gets colder (so warm-ups lengthen innocently), ATF steps up at trip 18 and the battery slowly sags.
function fakeHistory() {
  const base = summarizeTrip(simulateDrive({ durationS: 1200 }), []), j = (i, a) => a * Math.sin(i * 12.9898) * Math.cos(i * 4.1414);
  demoTrips = Array.from({ length: 28 }, (_, i) => {
    const iat = 62 + 14 * Math.sin(i * 0.55) + j(i, 6), load = 40 + ((i * 5) % 11) * 2;
    return { ...base, id: new Date(Date.now() - (28 - i) * 3 * 864e5).toISOString(), startIatF: iat, avgIatF: iat + 3, cruiseLoad: load, cruiseMph: 62, avgMph: 38 + j(i, 4), stopFrac: 0.18 + j(i, 0.04),
      warmupMin: 6 + (70 - iat) * 0.08 + j(i, 0.15), peakCoolantF: 192 + (iat - 70) * 0.05 + j(i, 1), cruiseAtfDeltaF: 95 + 0.8 * (load - 50) + (i >= 18 ? 11 : 0) + j(i, 1.2),
      avgAtfF: 175 + (i >= 18 ? 11 : 0) + j(i, 2), peakAtfF: 198 + (i >= 18 ? 11 : 0) + j(i, 2), keyOnVolts: 12.8 - (i > 8 ? (i - 8) * 0.011 : 0) - (70 - iat) * 0.002 + j(i, 0.01),
      demoAtf: i >= 18 ? 11 : 0, avgChargeVolts: 14.1 + (70 - iat) * 0.004 + j(i, 0.03), mpg: 21 + j(i, 0.6), idleTrimB1: 1.2 + j(i, 0.4), idleTrimB2: 0.9 + j(i, 0.4), cruiseTrimB1: 1.4 + j(i, 0.4), cruiseTrimB2: 1 + j(i, 0.4), warmIdleRpm: 750 + j(i, 12), alerts: [] };
  });
}

// A demo trip's second-by-second data: the simulator, with the transmission running hotter after the step.
const demoSamples = (id) => { const t = demoTrips.find((x) => x.id === id); return t ? simulateDrive({ durationS: 1200 }).map((s) => ({ ...s, atfF: s.atfF == null ? null : s.atfF + t.demoAtf })) : null; };
function toggleDemo() { if (demoTrips.length) demoTrips = []; else fakeHistory(); demoSvc = null; showService(); return demoTrips.length > 0; }

// Invented service history for the demo (dates relative to today), so the schedule shows a mix of states.
function demoService() {
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10), soon = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
  return { entries: [
    { id: 'd1', date: ago(95), odo: 59200, title: 'Odometer reading', items: ['odometer'] },
    { id: 'd2', date: ago(210), odo: 57350, title: 'Oil change and tire rotation', items: ['oil', 'rotate'], notes: 'Invented demo entry.' },
    { id: 'd3', date: ago(700), odo: 52800, title: 'Brake inspection', items: ['brakeCheck', 'multipoint'], notes: 'Invented demo entry. Pads 9/32 in.' },
    { id: 'd4', date: ago(730), odo: 52700, title: 'State emissions inspection', items: ['inspection'], goodUntil: soon(35) },
  ] };
}

(async () => {
  $('boot').remove(); $('idle').classList.remove('hidden');
  store = await openStore();
  trends = initTrends({ store, loadCfg, demoTrips: () => demoTrips, demoSamples, toggleDemo, service: currentService, addService });
  if (q.has('history')) fakeHistory(); // invented trips, labelled as demo data wherever they show
  for (const id of await store.orphanTripIds()) await closeTrip(store, id, []); // tab died mid-drive: summarize what was saved
  uploadNow(); showService(); syncService().then(showService);
  if (!navigator.bluetooth && !DEMO) { showTab('trends', false); $('connect').classList.add('hidden'); } // desktop: analysis first
  if (q.get('view') === 'diagnostics') showTab('trends', false); // deep link: bookmark Diagnostics on the Mac
  if (DEMO) demoDrive();
})();
