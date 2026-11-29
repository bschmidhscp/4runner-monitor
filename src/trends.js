import { fetchSummaries, fetchTrip } from './sync.js';
import { detectDrift } from './drift.js';
import { tripDebrief, trendInsights, typicalOf } from './insights.js';
import { DRIFT_RULES, LIMITS } from './rules.js';

const $ = (id) => document.getElementById(id);
const C = { info: '#2997ff', watch: '#ff9f0a', alert: '#ff453a', text: '#f5f5f7', dim: '#86868b', grid: 'rgba(255,255,255,.08)' };
const M = [
  { key: 'cruiseAtfDeltaF', label: 'Highway trans fluid over outside air', unit: '°F', d: 0 }, { key: 'avgAtfF', label: 'Average trans fluid temp', unit: '°F', d: 0 },
  { key: 'peakAtfF', label: 'Peak trans fluid temp', unit: '°F', d: 0 }, { key: 'peakCoolantF', label: 'Peak coolant temp', unit: '°F', d: 0 },
  { key: 'warmupMin', label: 'Warm-up time', unit: 'min', d: 1 }, { key: 'keyOnVolts', label: 'Battery at start', unit: 'V', d: 2 },
  { key: 'avgChargeVolts', label: 'Charging voltage', unit: 'V', d: 2 }, { key: 'idleTrimB1', label: 'Idle fuel trim, bank 1', unit: '%', d: 1 },
  { key: 'idleTrimB2', label: 'Idle fuel trim, bank 2', unit: '%', d: 1 }, { key: 'cruiseTrimB1', label: 'Highway fuel trim, bank 1', unit: '%', d: 1 },
  { key: 'cruiseTrimB2', label: 'Highway fuel trim, bank 2', unit: '%', d: 1 }, { key: 'warmIdleRpm', label: 'Warm idle speed', unit: 'rpm', d: 0 },
  { key: 'mpg', label: 'Fuel economy, estimated', unit: 'mpg', d: 1 }, { key: 'miles', label: 'Distance', unit: 'mi', d: 1 },
];
const STATS = [['miles', 'Miles', 1], ['warmupMin', 'Warm-up (min)', 1], ['peakAtfF', 'Peak trans fluid °F', 0], ['avgAtfF', 'Avg trans fluid °F', 0],
  ['peakCoolantF', 'Peak coolant °F', 0], ['keyOnVolts', 'Battery at start V', 2], ['avgChargeVolts', 'Charging V', 2], ['warmIdleRpm', 'Warm idle rpm', 0],
  ['idleTrimB1', 'Idle trim B1 %', 1], ['idleTrimB2', 'Idle trim B2 %', 1], ['cruiseTrimB1', 'Highway trim B1 %', 1], ['cruiseTrimB2', 'Highway trim B2 %', 1], ['mpg', 'mpg (est.)', 1]];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const fmt = (v, d) => (v == null ? '--' : v.toFixed(d));
const axis = () => ({ stroke: C.dim, font: '12px -apple-system, Inter, system-ui', grid: { stroke: C.grid, width: 1 }, ticks: { show: false }, size: 46 });
const fade = (rgb) => (u) => { const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height); g.addColorStop(0, `rgba(${rgb},.32)`); g.addColorStop(1, `rgba(${rgb},0)`); return g; };

export function initTrends({ store, loadCfg, demoTrips }) {
  let trips = [], range = 90, metric = 'cruiseAtfDeltaF', selected = null, drift = [], cache = {}, note = '';
  try { cache = JSON.parse(localStorage.getItem('monitor.cache') || '{}'); } catch { /* private window */ }
  const visible = () => (range ? trips.filter((t) => Date.parse(t.id) > Date.now() - range * 864e5) : trips);
  const li = (l) => `<li data-level="${l.level}">${l.text}</li>`;

  async function refresh() {
    const cfg = loadCfg();
    let remote = []; note = '';
    if (cfg.token && cfg.owner) {
      try { remote = await fetchSummaries(cfg, fetch, cache); try { localStorage.setItem('monitor.cache', JSON.stringify(cache)); } catch { /* ignore */ } }
      catch (e) { note = `GitHub unavailable (${e.message}). Showing this device only.`; }
    }
    const all = new Map();
    for (const s of [...remote, ...(await store.listTrips()).map((t) => t.summary), ...demoTrips()]) all.set(s.id, s);
    trips = [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    drift = detectDrift(trips);
    render();
  }

  function mrow(m, rows) {
    const v = rows.map((s) => s[m.key]).filter((x) => x != null);
    if (!v.length) return '';
    const cur = v.at(-1), typ = mean(v.slice(0, -1)), flag = drift.some((d) => d.metric === m.key);
    const pts = v.slice(-30), lo = Math.min(...pts), rng = Math.max(...pts) - lo || 1;
    const d = pts.map((x, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, pts.length - 1)) * 88} ${(22 - ((x - lo) / rng) * 20).toFixed(1)}`).join('');
    const delta = typ == null ? 'First trip' : `${cur - typ >= 0 ? '+' : ''}${(cur - typ).toFixed(m.d)} vs usual`;
    return `<button class="mrow${flag ? ' flag' : ''}${m.key === metric ? ' on' : ''}" data-k="${m.key}"><span class="mn">${m.label}</span><span class="mv">${cur.toFixed(m.d)}<small>${m.unit}</small></span><svg viewBox="0 0 88 24" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg><em>${flag ? 'Drifting' : delta}</em></button>`;
  }

  function render() {
    const rows = visible(), last = trips.at(-1);
    if (last) {
      const rep = tripDebrief(last, typicalOf(trips.filter((t) => t.id !== last.id)), drift), tr = trendInsights(trips);
      $('health').dataset.level = rep.ok ? 'good' : 'watch';
      $('health').innerHTML = `<p class="sub">Last trip, ${new Date(last.id).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</p><h2>${rep.headline}</h2><ul class="lines">${rep.lines.map(li).join('')}</ul>` +
        (tr.length ? `<h3>Changing over time</h3><ul class="lines">${tr.map(li).join('')}</ul>` : '') + (note ? `<p class="dim">${note}</p>` : '');
    } else $('health').innerHTML = `<h2>No trips yet</h2><p class="dim">Connect the adapter and drive, or open the demo. ${note}</p>`;
    const miles = rows.reduce((a, t) => a + (t.miles || 0), 0);
    $('kpis').innerHTML = [[rows.length, 'trips'], [miles.toFixed(0), 'miles'], [rows.filter((t) => t.alerts.length).length, 'trips with alerts']].map(([n, l]) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`).join('');
    $('multiples').innerHTML = M.map((m) => mrow(m, rows)).join('');
    $('metric').innerHTML = M.map((m) => `<option value="${m.key}"${m.key === metric ? ' selected' : ''}>${m.label}${drift.some((d) => d.metric === m.key) ? ' (drifting)' : ''}</option>`).join('');
    $('range').querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.d) === range));
    $('list').innerHTML = [...rows].reverse().map((s) => `<button class="trip${s.id === selected ? ' on' : ''}" data-id="${s.id}"><span>${new Date(s.id).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}<small>${new Date(s.id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></span><span>${s.miles} mi${s.alerts.length ? `<i class="badge">${s.alerts.length}</i>` : ''}</span></button>`).join('') || '<p class="dim pad">No trips in this range.</p>';
    chart(rows);
    const d = drift.find((x) => x.metric === metric), rule = DRIFT_RULES.find((r) => r.metric === metric);
    $('metricNote').textContent = d ? d.message : rule ? `The shaded band is your earlier average plus or minus ${rule.relative ? rule.limit * 100 + '%' : rule.limit + rule.unit}. Click a point to open that trip.` : 'Click a point to open that trip.';
    if (selected) openTrip(selected, true);
  }

  // Trip points, a 5-trip average with a soft fill, the normal band and alert limit lines.
  function chart(rows) {
    const host = $('explorer'), key = metric;
    host.innerHTML = '';
    const pts = rows.filter((s) => s[key] != null);
    if (pts.length < 2 || !window.uPlot) { host.innerHTML = '<p class="dim pad">Not enough trips to chart yet.</p>'; return; }
    const v = pts.map((s) => s[key]), x = pts.map((s) => Date.parse(s.id) / 1000), m = mean(v.slice(0, Math.max(1, v.length - 10)));
    const rule = DRIFT_RULES.find((r) => r.metric === key), lim = rule ? (rule.relative ? rule.limit * Math.abs(m) : rule.limit) : null;
    const avg = v.map((_, i) => mean(v.slice(Math.max(0, i - 4), i + 1)));
    new uPlot({
      width: host.clientWidth || 320, height: host.clientWidth < 500 ? 240 : 340, cursor: { points: { size: 10, fill: C.text } },
      legend: { show: false }, axes: [axis(), axis()],
      scales: { y: { range: (_, lo, hi) => { const all = [lo, hi, ...(LIMITS[key] ?? []).map((l) => l.v), ...(lim ? [m - lim, m + lim] : [])], a = Math.min(...all), b = Math.max(...all), pad = (b - a) * 0.1 || 1; return [a - pad, b + pad]; } } },
      series: [{}, { stroke: C.info, width: 0, points: { size: 7, fill: C.info, stroke: '#000', width: 2 } }, { stroke: C.text, width: 2, fill: fade('41,151,255'), paths: uPlot.paths.spline() }],
      hooks: {
        drawClear: [(p) => {
          const { ctx } = p, { left, width } = p.bbox;
          if (lim) { const y1 = p.valToPos(m + lim, 'y', true), y2 = p.valToPos(m - lim, 'y', true); ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(left, y1, width, y2 - y1); }
          for (const l of LIMITS[key] ?? []) { const y = p.valToPos(l.v, 'y', true); ctx.strokeStyle = C[l.level]; ctx.globalAlpha = 0.7; ctx.setLineDash([4, 8]); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
        }],
        ready: [(p) => { p.over.style.cursor = 'pointer'; p.over.onclick = () => { const i = p.cursor.idx; if (i != null) { selected = pts[i].id; render(); $('detail').scrollIntoView({ behavior: 'smooth' }); } }; }],
      },
    }, [x, v, avg], host);
  }

  async function openTrip(id, quiet) {
    selected = id;
    const sum = trips.find((t) => t.id === id); if (!sum) return;
    $('detail').classList.remove('hidden');
    const others = trips.filter((t) => t.id !== id);
    $('detailHead').innerHTML = `<h2>${new Date(id).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2><p class="sub">${new Date(id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, ${sum.miles} miles${sum.alerts.map((a) => `<i class="badge">${a}</i>`).join('')}</p>`;
    $('detailLines').innerHTML = tripDebrief(sum, typicalOf(others), []).lines.map(li).join('');
    $('stats').innerHTML = STATS.map(([k, l, d]) => `<div class="stat"><span>${l}</span><b>${fmt(sum[k], d)}</b><small>usual ${fmt(mean(others.map((t) => t[k]).filter((v) => v != null)), d)}</small></div>`).join('');
    if (!quiet) $('list').querySelectorAll('.trip').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    $('series').innerHTML = '<p class="dim pad">Loading drive data...</p>';
    try {
      const local = await store.getSamples(id), cfg = loadCfg();
      const samples = local.length ? local : (cfg.token ? (await fetchTrip(cfg, id)).samples : []);
      if (selected === id) drawSeries(samples);
    } catch (e) { $('series').innerHTML = `<p class="dim pad">Could not load drive data (${e.message}).</p>`; }
  }

  function drawSeries(samples) {
    const host = $('series'); host.innerHTML = '';
    if (!samples.length) { host.innerHTML = '<p class="dim pad">No second-by-second data for this trip (demo trips only keep summaries).</p>'; return; }
    const t0 = samples[0].t, x = samples.map((s) => (s.t - t0) / 60000), col = (k) => samples.map((s) => s[k]);
    const trim = (b) => samples.map((s) => (s[`stft${b}`] == null || s[`ltft${b}`] == null ? null : s[`stft${b}`] + s[`ltft${b}`]));
    const defs = [
      ['Temperatures, °F', [['Trans fluid', col('atfF'), C.info, '41,151,255'], ['Coolant', col('coolantF'), C.watch]]],
      ['Speed, mph', [['Speed', col('mph'), C.text, '245,245,247']]], ['Engine speed, rpm', [['RPM', col('rpm'), C.text]]],
      ['Battery and charging, V', [['Volts', col('volts'), C.info]]], ['Fuel trim, %', [['Bank 1', trim(1), C.info], ['Bank 2', trim(2), C.watch]]],
    ];
    for (const [title, series] of defs) {
      const card = document.createElement('div'); card.className = 'sub'; card.innerHTML = `<h3>${title}</h3>`; host.append(card);
      new uPlot({
        width: host.clientWidth || 320, height: 160, axes: [axis(), axis()], scales: { x: { time: false } }, cursor: { sync: { key: 'trip' }, points: { size: 8 } },
        series: [{}, ...series.map(([label, , stroke, rgb]) => ({ label, stroke, width: 1.6, ...(rgb ? { fill: fade(rgb) } : {}) }))],
      }, [x, ...series.map((s) => s[1])], card);
    }
  }

  $('list').onclick = (e) => { const b = e.target.closest('.trip'); if (b) openTrip(b.dataset.id); };
  $('metric').onchange = (e) => { metric = e.target.value; render(); };
  $('multiples').onclick = (e) => { const b = e.target.closest('.mrow'); if (b) { metric = b.dataset.k; render(); $('explorer').scrollIntoView({ behavior: 'smooth', block: 'center' }); } };
  $('range').onclick = (e) => { if (e.target.dataset.d != null) { range = Number(e.target.dataset.d); render(); } };
  $('closeDetail').onclick = () => { selected = null; $('detail').classList.add('hidden'); render(); };
  $('export').onclick = () => {
    const cols = ['id', ...STATS.map((s) => s[0]), 'alerts'];
    const csv = [cols.join(','), ...visible().map((t) => cols.map((c) => (c === 'alerts' ? `"${t.alerts.join(' ')}"` : t[c] ?? '')).join(','))].join('\n');
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: '4runner-trips.csv' });
    a.click(); URL.revokeObjectURL(a.href);
  };
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => !$('trends').classList.contains('hidden') && render(), 200); });
  return { refresh };
}
