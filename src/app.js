import { POLL, parseReply, parseDtcs } from './pids.js';
import { createAlertEngine } from './alerts.js';
import { connectCx } from './obd.js';
import { openStore } from './store.js';
import { closeTrip, uploadPending, fetchSummaries } from './sync.js';
import { simulateDrive } from './sim.js';
import { summarizeTrip, healthReport } from './trip.js';
import { detectDrift } from './drift.js';
import { DRIFT_RULES } from './rules.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const DEMO = q.has('demo') || q.has('faults');
const LEVELS = ['watch', 'alert', 'critical'];
const GAUGE_OF = { atf: 'atf', coolant: 'coolant', charge: 'volts', battery: 'volts', trim: 'trim' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const guard = (fn) => { try { return fn(); } catch { return null; } }; // localStorage / audio / wake lock can throw in private windows

let store, link, run = null, demoTrips = [];
const loadCfg = () => ({ repo: '4runner-data', ...JSON.parse(guard(() => localStorage.getItem('monitor.github')) || '{}') });

// ---- alerts: banner + chime ----
let audio, chimeTimer;
const chime = () => guard(() => {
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
  st.top = top;
  for (const a of fresh) if (!st.chimed.has(a.id)) { st.chimed.add(a.id); chime(); }
  for (const id of [...st.chimed]) if (!active.some((a) => a.id === id)) st.chimed.delete(id);
  const loud = top && top.level !== 'watch';
  if (loud && !chimeTimer) chimeTimer = setInterval(chime, 2000); // repeats until acknowledged
  if (!loud && chimeTimer) { clearInterval(chimeTimer); chimeTimer = null; }
  for (const [pre, g] of Object.entries(GAUGE_OF)) {
    const lv = active.filter((a) => a.id.startsWith(pre)).map((a) => LEVELS.indexOf(a.level));
    $(`g-${g}`).dataset.level = lv.length ? LEVELS[Math.max(...lv)] : '';
  }
}
$('ack').onclick = () => { if (run) { for (const a of run.active) run.acked.add(a.id); showAlerts(run.active, run); } };

// ---- drive ----
const f = (v, d = 0) => (v == null ? '--' : v.toFixed(d));
const sum = (a, b) => (a == null || b == null ? null : a + b);
function render(s) {
  $('v-atf').textContent = f(s.atfF); $('v-coolant').textContent = f(s.coolantF); $('v-volts').textContent = f(s.volts, 1);
  const t1 = sum(s.stft1, s.ltft1), t2 = sum(s.stft2, s.ltft2);
  $('v-trim').textContent = `${f(t1, 1)} / ${f(t2, 1)}`;
  $('strip').innerHTML = `<span>RPM <b>${f(s.rpm)}</b></span><span>MPH <b>${f(s.mph)}</b></span><span>Load <b>${f(s.load)}%</b></span>` +
    `<span><b>${s.closedLoop == null ? '--' : s.closedLoop ? 'Closed loop' : 'Open loop'}</b></span><span>MIL <b>${s.mil == null ? '--' : s.mil ? 'ON' : 'off'}</b></span>` +
    (s.dtcs?.length ? `<span>Codes <b>${s.dtcs.join(' ')}</b></span>` : '');
}

function startRun(demo) {
  run = { demo, id: null, engine: createAlertEngine(), seen: new Map(), acked: new Set(), chimed: new Set(), active: [], samples: [], stop: false };
  $('connect').classList.add('hidden'); $('demo').classList.add('hidden'); $('end').classList.remove('hidden');
  navigator.wakeLock?.request('screen').catch(() => {});
  return run;
}

function onSample(r, s) {
  r.id ||= new Date(s.t).toISOString();
  if (r.demo) r.samples.push(s); else store.addSample(r.id, s);
  r.active = r.engine.update(s);
  for (const a of r.active) r.seen.set(a.id, a);
  render(s); showAlerts(r.active, r);
}

async function endTrip() {
  const r = run; if (!r || r.stop) return;
  r.stop = true; run = null; clearInterval(chimeTimer); chimeTimer = null;
  $('banner').classList.add('hidden'); $('end').classList.add('hidden'); $('connect').classList.remove('hidden'); $('demo').classList.remove('hidden');
  link?.close(); link = null;
  const seen = [...r.seen.values()];
  if (r.demo) { if (r.samples.length) demoTrips.push(summarizeTrip(r.samples, seen)); }
  else { await closeTrip(store, r.id, seen); uploadNow(); }
  $('dbg').textContent = 'Trip ended.';
  showTab('trends');
}

async function uploadNow() {
  const cfg = loadCfg();
  if (!cfg.token || !cfg.owner) return;
  const { uploaded, failed } = await uploadPending(store, cfg);
  $('dbg').textContent = `Sync: ${uploaded} uploaded, ${failed} queued`;
}

async function demoDrive() {
  const r = startRun(true), speed = Number(q.get('speed')) || 1;
  const samples = simulateDrive({ durationS: Number(q.get('dur')) || 1200, faults: (q.get('faults') || '').split(',').filter(Boolean) });
  $('dbg').textContent = 'Demo mode: simulated data';
  for (const s of samples) { if (r.stop) return; onSample(r, s); await sleep(1000 / speed); }
  endTrip();
}

async function drive() {
  try { link = await connectCx(); } catch (e) { $('dbg').textContent = `Connect failed: ${e.message}`; return; }
  const r = startRun(false);
  link.onDisconnect(endTrip);
  let dtcs = null, lastDtc = -Infinity;
  while (!r.stop) {
    const t0 = Date.now(), s = { t: t0 };
    for (const p of POLL) {
      const text = await link.request(p.header, p.cmd);
      s[p.key] = p.parse(parseReply(text));
      if (p.key === 'atfF') $('dbg').textContent = `ATF raw "${text}" → ${s.atfF}`; // calibration aid
    }
    if (t0 - lastDtc > 300000) { dtcs = parseDtcs(await link.request('7E0', '03')) ?? dtcs; lastDtc = t0; }
    s.dtcs = dtcs;
    if (r.stop) break;
    onSample(r, s);
    await sleep(Math.max(0, 1000 - (Date.now() - t0)));
  }
}

$('connect').onclick = () => { chime(); drive(); }; // chime() inside the tap unlocks audio on iOS
$('demo').onclick = () => { audio ||= guard(() => new AudioContext()); demoDrive(); };
$('end').onclick = endTrip;

// ---- settings ----
$('settings').onclick = () => { const c = loadCfg(); $('owner').value = c.owner || ''; $('token').value = c.token || ''; $('dlg').showModal(); };
$('dlg').onclose = () => {
  if ($('dlg').returnValue !== 'save') return;
  guard(() => localStorage.setItem('monitor.github', JSON.stringify({ owner: $('owner').value.trim(), repo: '4runner-data', token: $('token').value.trim() })));
  uploadNow();
};

// ---- trends ----
function showTab(name) {
  $('drive').classList.toggle('hidden', name !== 'drive'); $('trends').classList.toggle('hidden', name !== 'trends');
  $('tabDrive').classList.toggle('on', name === 'drive'); $('tabTrends').classList.toggle('on', name === 'trends');
  if (name === 'trends') loadTrends();
}
$('tabDrive').onclick = () => showTab('drive'); $('tabTrends').onclick = () => showTab('trends');
$('refresh').onclick = loadTrends;

async function loadTrends() {
  const cfg = loadCfg();
  let remote = [], note = '';
  if (cfg.token && cfg.owner) { try { remote = await fetchSummaries(cfg); } catch (e) { note = `GitHub unavailable (${e.message}); showing this device only.`; } }
  const all = new Map();
  for (const s of [...remote, ...(await store.listTrips()).map((t) => t.summary), ...demoTrips]) all.set(s.id, s);
  const trips = [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const drift = detectDrift(trips);
  const rep = trips.length ? healthReport(trips.at(-1), drift) : { ok: true, lines: ['No trips yet. Drive or run the demo.'] };
  $('health').className = `card${rep.ok ? '' : ' bad'}`;
  $('health').innerHTML = `<h3>Health report${note ? ' · ' + note : ''}</h3>` + rep.lines.map((l) => `<div>${l}</div>`).join('');
  $('list').innerHTML = [...trips].reverse().map((s) => `<div class="trip"><span>${new Date(s.id).toLocaleString()}</span><span>${s.miles} mi${s.alerts.map((a) => `<span class="badge">${a}</span>`).join('')}</span></div>`).join('');
  drawCharts(trips);
}

function drawCharts(trips) {
  $('charts').innerHTML = '';
  if (!window.uPlot) return;
  for (const r of DRIFT_RULES) {
    const pts = trips.map((s, i) => [i, s[r.metric]]).filter((p) => p[1] != null);
    if (pts.length < 2) continue;
    const v = pts.map((p) => p[1]), base = v.slice(0, Math.max(1, v.length - 10)), m = base.reduce((a, b) => a + b, 0) / base.length;
    const lim = r.relative ? r.limit * Math.abs(m) : r.limit; // normal band = earlier-trips average ± drift limit
    const el = document.createElement('div'); el.className = 'card'; el.innerHTML = `<h3>${r.label}</h3>`;
    $('charts').append(el);
    new uPlot({
      width: el.clientWidth - 28, height: 160, scales: { x: { time: false } },
      axes: [{ stroke: '#7d8996', grid: { stroke: '#232a32' } }, { stroke: '#7d8996', grid: { stroke: '#232a32' } }],
      series: [{}, { stroke: '#37d6a0', width: 0, points: { size: 7, fill: '#37d6a0' } }],
      hooks: { drawClear: [(u) => { // shade the normal band behind the points
        const { ctx } = u, y1 = u.valToPos(m + lim, 'y', true), y2 = u.valToPos(m - lim, 'y', true), { left, width } = u.bbox;
        ctx.fillStyle = 'rgba(55,214,160,.18)'; ctx.fillRect(left, y1, width, y2 - y1);
      }] },
    }, [pts.map((p) => p[0]), v], el);
  }
}

// Dev only: 20 fake trips with an ATF shift after the 10th (demo mode, never stored or uploaded)
if (DEMO) {
  $('gen').classList.remove('hidden');
  $('gen').onclick = () => {
    const base = summarizeTrip(simulateDrive({ durationS: 1200 }), []);
    demoTrips = Array.from({ length: 20 }, (_, i) => ({ ...base, id: new Date(Date.now() - (20 - i) * 864e5).toISOString(),
      avgAtfF: base.avgAtfF + (i >= 10 ? 13 : 0) + Math.sin(i * 3), peakCoolantF: base.peakCoolantF + Math.cos(i), keyOnVolts: base.keyOnVolts + 0.02 * Math.sin(i) }));
    loadTrends();
  };
}

(async () => {
  store = await openStore();
  for (const id of await store.orphanTripIds()) await closeTrip(store, id, []); // tab died mid-drive: summarize what was saved
  uploadNow();
  if (q.has('demo') || q.has('faults')) demoDrive();
})();
