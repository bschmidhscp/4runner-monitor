import { fetchSummaries, fetchTrip } from './sync.js';
import { analyze, MODELS } from './analysis.js';
import { tripDebrief, typicalOf } from './insights.js';
import { LIMITS } from './rules.js';

const $ = (id) => document.getElementById(id);
const C = { info: '#2997ff', watch: '#ff9f0a', alert: '#ff453a', text: '#f5f5f7', dim: '#86868b', grid: 'rgba(255,255,255,.08)' };
const M = [...MODELS, { key: 'avgAtfF', label: 'Average transmission fluid temperature', unit: '°F', d: 0 }, { key: 'peakAtfF', label: 'Peak transmission fluid temperature', unit: '°F', d: 0 }, { key: 'miles', label: 'Distance', unit: 'mi', d: 1 }];
const STATS = [['miles', 'Miles', 1], ['warmupMin', 'Warm-up (min)', 1], ['peakAtfF', 'Peak trans fluid °F', 0], ['avgAtfF', 'Avg trans fluid °F', 0],
  ['peakCoolantF', 'Peak coolant °F', 0], ['keyOnVolts', 'Battery at start V', 2], ['avgChargeVolts', 'Charging V', 2], ['warmIdleRpm', 'Warm idle rpm', 0],
  ['idleTrimB1', 'Idle trim B1 %', 1], ['idleTrimB2', 'Idle trim B2 %', 1], ['cruiseTrimB1', 'Highway trim B1 %', 1], ['cruiseTrimB2', 'Highway trim B2 %', 1], ['mpg', 'mpg (est.)', 1]];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const fmt = (v, d) => (v == null ? '--' : v.toFixed(d));
const axis = () => ({ stroke: C.dim, font: '12px -apple-system, Inter, system-ui', grid: { stroke: C.grid, width: 1 }, ticks: { show: false }, size: 46 });
const fade = (rgb) => (u) => { if (!Number.isFinite(u.bbox?.height)) return `rgba(${rgb},.3)`; /* legend asks before the chart has a size */ const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height); g.addColorStop(0, `rgba(${rgb},.32)`); g.addColorStop(1, `rgba(${rgb},0)`); return g; };

// Tiny chart of how far each trip sits from what its conditions predict (in units of normal scatter).
function resSvg(it) {
  const r = it.a.rows.map((x) => x.resid / it.a.sigma), n = r.length, y = (v) => 24 - Math.max(-3.5, Math.min(3.5, v)) * 5.6;
  const d = r.map((v, i) => `${i ? 'L' : 'M'}${((i / (n - 1)) * 140).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const cp = it.cp != null ? `<path class="cp" d="M${((it.cp / (n - 1)) * 140).toFixed(1)} 2V46"/>` : '';
  return `<svg class="res" viewBox="0 0 140 48" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="${y(2)}" width="140" height="${y(-2) - y(2)}" class="band"/><path class="zero" d="M0 24H140"/>${cp}<path class="line" d="${d}"/></svg>`;
}

export function initTrends({ store, loadCfg, demoTrips, demoSamples, toggleDemo }) {
  let trips = [], range = 90, metric = 'cruiseAtfDeltaF', selected = null, an = analyze([]), cache = {}, note = '';
  try { cache = JSON.parse(localStorage.getItem('monitor.cache') || '{}'); } catch { /* private window */ }
  const visible = () => (range ? trips.filter((t) => Date.parse(t.id) > Date.now() - range * 864e5) : trips);
  const li = (l) => `<li data-level="${l.level}">${l.text}</li>`;
  const bad = (k) => an.items.some((i) => i.key === k && i.worse);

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
    an = analyze(trips); // always on the full history: the range only changes what is drawn
    render();
  }

  function renderFindings(rows) {
    const found = [...an.items, ...an.projections];
    let title, sub;
    if (!trips.length) { title = 'No trips yet'; sub = `Trends appear once you have driven a few times. To see how it works now, choose Show demo data. ${note}`; }
    else if (!an.ready) { title = 'Still learning your truck'; sub = `${trips.length} of 10 trips so far. After 10, this learns what is normal at each air temperature, load and speed, and tells you when something moves.`; }
    else if (!found.length) { title = 'Nothing unusual'; sub = `Across ${an.n} trips, every measurement is where the conditions say it should be. Weather and driving style are already accounted for.`; }
    else { const k = an.items.length; title = k ? `${k} ${k === 1 ? 'thing has' : 'things have'} changed` : 'Nothing has changed, one thing to watch'; sub = `Compared with what is normal for your truck at the same air temperature, load and speed, across ${an.n} trips.${note ? ' ' + note : ''}`; }
    $('find').innerHTML = `<h2></h2><p class="sub"></p><div class="list" id="findings"></div><div id="hyps"></div>`;
    const demo = demoTrips().length > 0;
    $('find').querySelector('h2').textContent = title; $('find').querySelector('.sub').textContent = (demo ? 'Demo data: 28 invented trips over 12 weeks. ' : '') + sub;
    $('demo').textContent = demo ? 'Hide demo data' : 'Show demo data';
    $('findings').innerHTML = found.map((f) => `<div class="row2" data-level="${f.level}"><i class="st"></i><div><h3></h3><p></p></div>${f.a ? resSvg(f) : '<span></span>'}</div>`).join('');
    $('findings').querySelectorAll('.row2').forEach((n, i) => { n.querySelector('h3').textContent = found[i].title; n.querySelector('p').textContent = found[i].detail; });
    if (!found.length) $('findings').remove();
    $('hyps').innerHTML = an.hypotheses.length ? `<h3>What it could mean</h3>` + an.hypotheses.map(() => `<div class="hyp"><h4></h4><p></p><small></small></div>`).join('') : '';
    $('hyps').querySelectorAll('.hyp').forEach((n, i) => { const h = an.hypotheses[i]; n.querySelector('h4').textContent = h.title; n.querySelector('p').textContent = h.detail; n.querySelector('small').textContent = `Based on: ${h.evidence.join(', ')}`; });
  }

  function mrow(m, rows) {
    const v = rows.map((s) => s[m.key]).filter((x) => x != null);
    if (!v.length) return '';
    const mod = an.models[m.key], cur = v.at(-1), flag = bad(m.key);
    const pts = v.slice(-30), lo = Math.min(...pts), rng = Math.max(...pts) - lo || 1;
    const d = pts.map((x, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, pts.length - 1)) * 88} ${(22 - ((x - lo) / rng) * 20).toFixed(1)}`).join('');
    const dv = mod ? mod.rows.at(-1).resid : v.length > 1 ? cur - mean(v.slice(0, -1)) : null;
    const delta = dv == null ? 'First trip' : `${dv >= 0 ? '+' : ''}${dv.toFixed(m.d)} vs ${mod ? 'expected' : 'usual'}`;
    return `<button class="mrow${flag ? ' flag' : ''}${m.key === metric ? ' on' : ''}" data-k="${m.key}"><span class="mn">${m.label}</span><span class="mv">${cur.toFixed(m.d)}<small>${m.unit}</small></span><svg viewBox="0 0 88 24" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg><em>${flag ? 'Changed' : delta}</em></button>`;
  }

  function render() {
    const rows = visible(), last = trips.at(-1);
    renderFindings(rows);
    if (last) {
      const drift = an.items.filter((i) => i.worse).map((i) => ({ message: `${i.title}. ${i.detail}` })), rep = tripDebrief(last, typicalOf(trips.filter((t) => t.id !== last.id)), drift);
      $('health').innerHTML = `<h2>Last trip, ${new Date(last.id).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</h2><ul class="lines">${rep.lines.map(li).join('')}</ul>`;
    } else $('health').innerHTML = '';
    const miles = rows.reduce((a, t) => a + (t.miles || 0), 0);
    $('kpis').innerHTML = [[rows.length, 'trips'], [miles.toFixed(0), 'miles'], [rows.filter((t) => t.alerts.length).length, 'trips with alerts']].map(([n, l]) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`).join('');
    $('multiples').innerHTML = M.map((m) => mrow(m, rows)).join('');
    $('metric').innerHTML = M.map((m) => `<option value="${m.key}"${m.key === metric ? ' selected' : ''}>${m.label}${bad(m.key) ? ' (changed)' : ''}</option>`).join('');
    $('range').querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.d) === range));
    $('list').innerHTML = [...rows].reverse().map((s) => `<button class="trip${s.id === selected ? ' on' : ''}" data-id="${s.id}"><span>${new Date(s.id).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}<small>${new Date(s.id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></span><span>${s.miles} mi${s.alerts.length ? `<i class="badge">${s.alerts.length}</i>` : ''}</span></button>`).join('') || '<p class="dim pad">No trips in this range.</p>';
    chart(rows);
    if (selected) openTrip(selected, true);
  }

  // With a model: each trip against what its own conditions predict, plus the normal band. Without: points and a 5-trip average.
  function chart(rows) {
    const host = $('explorer'), key = metric, m = M.find((x) => x.key === key), mod = an.models[key], it = an.items.find((i) => i.key === key);
    host.innerHTML = '';
    const cut = range ? Date.now() - range * 864e5 : 0;
    const pts = mod ? mod.rows.filter((r) => r.t > cut) : rows.filter((s) => s[key] != null).map((s) => ({ id: s.id, t: Date.parse(s.id), y: s[key] }));
    if (pts.length < 2 || !window.uPlot) { host.innerHTML = '<p class="dim pad">Not enough trips to chart yet.</p>'; $('metricNote').textContent = ''; return; }
    const x = pts.map((p) => p.t / 1000), v = pts.map((p) => p.y), line = mod ? pts.map((p) => p.fit) : v.map((_, i) => mean(v.slice(Math.max(0, i - 4), i + 1)));
    const sig = mod ? mod.sigma : null, cpT = it?.cp != null ? Date.parse(it.since) / 1000 : null;
    $('metricNote').textContent = mod
      ? `The line is what to expect for each trip${mod.used.length ? `, given ${MODELS.find((q) => q.key === key).cov}` : ''}. The band is normal scatter, so a point outside it is unusual.${it ? ' ' + it.detail : ''}`
      : 'Points are trips and the line is a 5-trip average. Click a point to open that trip.';
    new uPlot({
      width: host.clientWidth || 320, height: host.clientWidth < 500 ? 240 : 340, cursor: { points: { size: 10, fill: C.text } },
      legend: { show: false }, axes: [axis(), axis()],
      scales: { y: { range: (_, lo, hi) => { const all = [lo, hi, ...(LIMITS[key] ?? []).map((l) => l.v), ...(sig ? line.flatMap((f) => [f - 2 * sig, f + 2 * sig]) : [])], a = Math.min(...all), b = Math.max(...all), pad = (b - a) * 0.1 || 1; return [a - pad, b + pad]; } } },
      series: [{}, { stroke: C.info, width: 0, points: { size: 7, fill: C.info, stroke: '#000', width: 2 } }, mod ? { stroke: C.text, width: 1.5, dash: [5, 5], paths: uPlot.paths.spline() } : { stroke: C.text, width: 2, fill: fade('41,151,255'), paths: uPlot.paths.spline() }],
      hooks: {
        drawClear: [(p) => {
          const { ctx } = p, { left, width, top, height } = p.bbox;
          if (sig) { ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); x.forEach((t, i) => ctx[i ? 'lineTo' : 'moveTo'](p.valToPos(t, 'x', true), p.valToPos(line[i] + 2 * sig, 'y', true))); for (let i = x.length - 1; i >= 0; i--) ctx.lineTo(p.valToPos(x[i], 'x', true), p.valToPos(line[i] - 2 * sig, 'y', true)); ctx.fill(); }
          for (const l of LIMITS[key] ?? []) { const y = p.valToPos(l.v, 'y', true); ctx.strokeStyle = C[l.level]; ctx.globalAlpha = 0.7; ctx.setLineDash([4, 8]); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
          if (cpT) { const cx = p.valToPos(cpT, 'x', true); ctx.strokeStyle = C.watch; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, top); ctx.lineTo(cx, top + height); ctx.stroke(); }
        }],
        ready: [(p) => { p.over.style.cursor = 'pointer'; p.over.onclick = () => { const i = p.cursor.idx; if (i != null) { selected = pts[i].id; render(); $('detail').scrollIntoView({ behavior: 'smooth' }); } }; }],
      },
    }, [x, v, line], host);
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
      const samples = local.length ? local : demoSamples(id) ?? (cfg.token ? (await fetchTrip(cfg, id)).samples : []);
      if (selected === id) drawSeries(samples);
    } catch (e) { $('series').innerHTML = `<p class="dim pad">Could not load drive data (${e.message}).</p>`; }
  }

  function drawSeries(samples) {
    const host = $('series'); host.innerHTML = '';
    if (!samples.length) { host.innerHTML = '<p class="dim pad">No second-by-second data for this trip .</p>'; return; }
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
        width: card.clientWidth || 320, height: 160, axes: [axis(), axis()], scales: { x: { time: false } }, cursor: { sync: { key: 'trip' }, points: { size: 8 } }, legend: { show: series.length > 1, live: false },
        series: [{}, ...series.map(([label, , stroke, rgb]) => ({ label, stroke, width: 1.6, ...(rgb ? { fill: fade(rgb) } : {}) }))],
      }, [x, ...series.map((s) => s[1])], card);
    }
  }

  $('demo').onclick = async () => { toggleDemo(); selected = null; $('detail').classList.add('hidden'); await refresh(); };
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
