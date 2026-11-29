import { fetchSummaries, fetchTrip } from './sync.js';
import { detectDrift } from './drift.js';
import { tripDebrief, trendInsights, typicalOf } from './insights.js';
import { DRIFT_RULES, LIMITS } from './rules.js';

const $ = (id) => document.getElementById(id);
const C = { data: '#6cc4ff', avg: '#e8f2fb', watch: '#ffb340', alert: '#ff4d4d', dim: '#8a9bb0', grid: '#263243', b2: '#ffb340' };
const METRICS = [
  ...DRIFT_RULES.map((r) => ({ key: r.metric, label: r.label, rule: r })),
  { key: 'avgAtfF', label: 'Average transmission fluid temp (°F)' }, { key: 'mpg', label: 'Fuel economy (mpg, estimated)' }, { key: 'peakAtfF', label: 'Peak transmission fluid temp (°F)' }, { key: 'avgChargeVolts', label: 'Charging voltage (V)' },
  { key: 'warmIdleRpm', label: 'Warm idle rpm' }, { key: 'miles', label: 'Trip distance (miles)' },
];
const STATS = [['miles', 'Miles', 1], ['warmupMin', 'Warm-up (min)', 1], ['peakAtfF', 'Peak trans fluid °F', 0], ['avgAtfF', 'Avg trans fluid °F', 0],
  ['peakCoolantF', 'Peak coolant °F', 0], ['keyOnVolts', 'Key-on volts', 2], ['avgChargeVolts', 'Charging volts', 2], ['warmIdleRpm', 'Warm idle rpm', 0],
  ['idleTrimB1', 'Idle trim B1 %', 1], ['idleTrimB2', 'Idle trim B2 %', 1], ['cruiseTrimB1', 'Cruise trim B1 %', 1], ['cruiseTrimB2', 'Cruise trim B2 %', 1]];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const fmt = (v, d) => (v == null ? '--' : v.toFixed(d));
const axes = (extra = []) => [{ stroke: C.dim, grid: { stroke: C.grid }, ticks: { stroke: C.grid } }, { stroke: C.dim, grid: { stroke: C.grid }, ticks: { stroke: C.grid } }, ...extra];

export function initTrends({ store, loadCfg, demoTrips }) {
  let trips = [], range = 90, metric = 'avgAtfF', selected = null, drift = [], cache = {}, note = '';
  try { cache = JSON.parse(localStorage.getItem('monitor.cache') || '{}'); } catch { /* private window */ }

  const visible = () => (range ? trips.filter((t) => Date.parse(t.id) > Date.now() - range * 864e5) : trips);

  async function refresh() {
    const cfg = loadCfg();
    let remote = []; note = '';
    if (cfg.token && cfg.owner) {
      try { remote = await fetchSummaries(cfg, fetch, cache); try { localStorage.setItem('monitor.cache', JSON.stringify(cache)); } catch { /* ignore */ } }
      catch (e) { note = `GitHub unavailable (${e.message}); showing this device only.`; }
    }
    const all = new Map();
    for (const s of [...remote, ...(await store.listTrips()).map((t) => t.summary), ...demoTrips()]) all.set(s.id, s);
    trips = [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    drift = detectDrift(trips);
    render();
  }

  function render() {
    const rows = visible(), last = trips.at(-1);
    const li = (l) => `<li data-level="${l.level}">${l.text}</li>`;
    if (last) {
      const rep = tripDebrief(last, typicalOf(trips.filter((t) => t.id !== last.id)), drift), tr = trendInsights(trips);
      $('health').className = `card${rep.ok ? '' : ' bad'}`;
      $('health').innerHTML = `<h2>${rep.headline}: last trip, ${new Date(last.id).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</h2><ul class="lines">${rep.lines.map(li).join('')}</ul>` +
        (tr.length ? `<h3 class="pad">What is changing over time</h3><ul class="lines">${tr.map(li).join('')}</ul>` : '') + (note ? `<p class="dim">${note}</p>` : '');
    } else $('health').innerHTML = `<h2>No trips yet</h2><p class="dim">Connect the adapter and drive, or try the demo. ${note}</p>`;
    const miles = rows.reduce((a, t) => a + (t.miles || 0), 0), alerts = rows.filter((t) => t.alerts.length).length;
    $('kpis').innerHTML = [[rows.length, 'trips'], [miles.toFixed(0), 'miles'], [alerts, 'trips with alerts'], [drift.length, 'drift flags']]
      .map(([n, l]) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`).join('');
    $('metric').innerHTML = METRICS.map((m) => `<option value="${m.key}"${m.key === metric ? ' selected' : ''}>${m.label}${drift.some((d) => d.metric === m.key) ? ' (drifting)' : ''}</option>`).join('');
    $('range').querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.d) === range));
    $('list').innerHTML = [...rows].reverse().map((s) => `<button class="trip${s.id === selected ? ' on' : ''}" data-id="${s.id}"><span>${new Date(s.id).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} <small>${new Date(s.id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></span><span>${s.miles} mi${s.alerts.length ? `<i class="badge">${s.alerts.length}</i>` : ''}</span></button>`).join('') || '<p class="dim pad">No trips in this range.</p>';
    chart($('explorer'), rows, metric, 300, true);
    const m = METRICS.find((x) => x.key === metric), d = drift.find((x) => x.metric === metric);
    $('metricNote').textContent = d ? d.message : m.rule ? `Shaded band is the earlier-trip average plus or minus ${m.rule.relative ? m.rule.limit * 100 + '%' : m.rule.limit}. Click a point to open that trip.` : 'Click a point to open that trip.';
    $('multiples').innerHTML = '';
    for (const r of DRIFT_RULES) {
      const card = document.createElement('div'); card.className = `card mini${drift.some((x) => x.metric === r.metric) ? ' bad' : ''}`;
      card.innerHTML = `<h3>${r.label}</h3>`; $('multiples').append(card);
      chart(card, rows, r.metric, 130, false);
      card.onclick = () => { metric = r.metric; $('explorer').scrollIntoView({ behavior: 'smooth', block: 'center' }); render(); };
    }
    if (selected) openTrip(selected, true);
  }

  // Trip points with 5-trip average, normal band and alert limit lines.
  function chart(host, rows, key, height, full) {
    host.querySelectorAll('.u-wrap, .uplot').forEach((n) => n.remove());
    const pts = rows.filter((s) => s[key] != null);
    if (pts.length < 2 || !window.uPlot) { if (full) host.innerHTML = '<p class="dim pad">Not enough trips to chart yet.</p>'; return; }
    const v = pts.map((s) => s[key]), x = pts.map((s) => Date.parse(s.id) / 1000);
    const base = v.slice(0, Math.max(1, v.length - 10)), m = mean(base), rule = DRIFT_RULES.find((r) => r.metric === key);
    const lim = rule ? (rule.relative ? rule.limit * Math.abs(m) : rule.limit) : null;
    const avg = v.map((_, i) => mean(v.slice(Math.max(0, i - 4), i + 1)));
    const w = host.clientWidth - 28 || 300;
    host.innerHTML = full ? '' : host.innerHTML;
    const u = new uPlot({
      width: w, height, legend: { show: full }, cursor: { points: { size: 9 } },
      axes: axes(), scales: { y: { range: (_, lo, hi) => { const all = [lo, hi, ...(LIMITS[key] ?? []).map((l) => l.v), ...(lim ? [m - lim, m + lim] : [])]; const a = Math.min(...all), b = Math.max(...all), pad = (b - a) * 0.08 || 1; return [a - pad, b + pad]; } } },
      series: [{ label: 'Date' }, { label: 'Trip', stroke: C.data, width: 0, points: { size: 7, fill: C.data, stroke: C.data } }, { label: '5-trip average', stroke: C.avg, width: 1.5 }],
      hooks: {
        drawClear: [(p) => {
          const { ctx } = p, { left, width } = p.bbox;
          if (lim) { const y1 = p.valToPos(m + lim, 'y', true), y2 = p.valToPos(m - lim, 'y', true); ctx.fillStyle = 'rgba(108,196,255,.12)'; ctx.fillRect(left, y1, width, y2 - y1); }
          for (const l of LIMITS[key] ?? []) { const y = p.valToPos(l.v, 'y', true); ctx.strokeStyle = C[l.level]; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke(); ctx.setLineDash([]); }
        }],
        ready: [(p) => { p.over.onclick = () => { const i = p.cursor.idx; if (i != null) { selected = pts[i].id; render(); $('detail').scrollIntoView({ behavior: 'smooth' }); } }; }],
      },
    }, [x, v, avg], host);
    return u;
  }

  async function openTrip(id, quiet) {
    selected = id;
    const sum = trips.find((t) => t.id === id); if (!sum) return;
    $('detail').classList.remove('hidden');
    const others = trips.filter((t) => t.id !== id);
    $('detailHead').innerHTML = `<h2>${new Date(id).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })}</h2>${sum.alerts.map((a) => `<i class="badge">${a}</i>`).join('')}`;
    $('detailLines').innerHTML = tripDebrief(sum, typicalOf(others), []).lines.map((l) => `<li data-level="${l.level}">${l.text}</li>`).join('');
    $('stats').innerHTML = STATS.map(([k, l, d]) => `<div class="stat"><span>${l}</span><b>${fmt(sum[k], d)}</b><small>typical ${fmt(mean(others.map((t) => t[k]).filter((x) => x != null)), d)}</small></div>`).join('');
    if (!quiet) $('list').querySelectorAll('.trip').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    $('series').innerHTML = '<p class="dim pad">Loading drive data...</p>';
    try {
      const local = await store.getSamples(id), cfg = loadCfg();
      const samples = local.length ? local : (cfg.token ? (await fetchTrip(cfg, id)).samples : []);
      if (selected !== id) return;
      drawSeries(samples);
    } catch (e) { $('series').innerHTML = `<p class="dim pad">Could not load drive data (${e.message}). Demo trips only have summaries.</p>`; }
  }

  function drawSeries(samples) {
    const host = $('series'); host.innerHTML = '';
    if (!samples.length) { host.innerHTML = '<p class="dim pad">No second-by-second data for this trip (demo trips only keep summaries).</p>'; return; }
    const t0 = samples[0].t, x = samples.map((s) => (s.t - t0) / 60000);
    const col = (k) => samples.map((s) => s[k]);
    const trim = (b) => samples.map((s) => (s[`stft${b}`] == null || s[`ltft${b}`] == null ? null : s[`stft${b}`] + s[`ltft${b}`]));
    const defs = [
      ['Temperatures (°F)', [['Trans fluid', col('atfF'), C.data], ['Coolant', col('coolantF'), C.watch]]],
      ['Speed (mph)', [['Speed', col('mph'), C.data]]],
      ['Engine speed (rpm)', [['RPM', col('rpm'), C.avg]]],
      ['Battery and charging (V)', [['Volts', col('volts'), C.data]]],
      ['Fuel trim (%)', [['Bank 1', trim(1), C.data], ['Bank 2', trim(2), C.b2]]],
    ];
    for (const [title, series] of defs) {
      const card = document.createElement('div'); card.className = 'sub'; card.innerHTML = `<h3>${title}</h3>`; host.append(card);
      new uPlot({
        width: host.clientWidth || 300, height: 150, axes: axes(), scales: { x: { time: false } }, cursor: { sync: { key: 'trip' } },
        series: [{ label: 'Minute' }, ...series.map(([label, , stroke]) => ({ label, stroke, width: 1.5 }))],
      }, [x, ...series.map((s) => s[1])], card);
    }
  }

  $('list').onclick = (e) => { const b = e.target.closest('.trip'); if (b) openTrip(b.dataset.id); };
  $('metric').onchange = (e) => { metric = e.target.value; render(); };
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
