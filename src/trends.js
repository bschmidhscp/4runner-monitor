import { fetchSummaries, fetchTrip } from './sync.js';
import { analyze, MODELS, AXES, signature } from './analysis.js';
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


const day = (id) => new Date(id).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const SYS = [{ label: 'Cooling', keys: ['peakCoolantF', 'warmupMin', 'warmIdleRpm'] }, { label: 'Transmission', keys: ['cruiseAtfDeltaF'] },
  { label: 'Power', keys: ['keyOnVolts', 'avgChargeVolts'] }, { label: 'Fuel', keys: ['idleTrimB1', 'idleTrimB2', 'cruiseTrimB1', 'cruiseTrimB2', 'mpg'] }];
const RN = AXES.length, RR = 120, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const pol = (k, r) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / RN; return [r * Math.cos(a), r * Math.sin(a)]; };
const rad = (b) => RR * Math.max(0, Math.min(1, 0.5 + b * 0.125)); // b = 0 (normal) sits at half radius, +4 scatters at the rim
const NS = 'http://www.w3.org/2000/svg';
const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent?.append(e); return e; };

// The signature plot: eight systems around a circle, outward = worse than this truck's normal. Springs move it, so scrubbing never jumps.
function createRadar(svg) {
  [4, 0, -2].forEach((b, i) => mk('circle', { r: rad(b), class: i === 1 ? 'ring base' : 'ring' }, svg));
  mk('circle', { r: rad(2), class: 'ring watch' }, svg);
  for (let k = 0; k < RN; k++) {
    const [x, y] = pol(k, RR + 6); mk('path', { class: 'spoke', d: `M0 0L${x.toFixed(1)} ${y.toFixed(1)}` }, svg);
    const [lx, ly] = pol(k, RR + 22), t = mk('text', { x: lx.toFixed(1), y: (ly + 3).toFixed(1), 'text-anchor': Math.abs(lx) < 6 ? 'middle' : lx > 0 ? 'start' : 'end' }, svg); t.textContent = AXES[k].label;
  }
  const poly = mk('path', { class: 'poly' }, svg), dots = AXES.map(() => mk('circle', { r: 3.5, class: 'vx' }, svg));
  const st = { cur: Array(RN).fill(0), vel: Array(RN).fill(0), tgt: Array(RN).fill(0), raf: 0, last: 0 };
  const draw = () => {
    const pts = st.cur.map((b, k) => pol(k, rad(b)));
    poly.setAttribute('d', 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L') + 'Z');
    pts.forEach((p, k) => { dots[k].setAttribute('cx', p[0].toFixed(1)); dots[k].setAttribute('cy', p[1].toFixed(1)); const b = st.cur[k]; dots[k].style.fill = b > 4 ? 'var(--alert)' : b > 2.5 ? 'var(--watch)' : 'var(--accent)'; });
  };
  const W = 16; // critically damped spring (no overshoot): settles in about a third of a second and can be retargeted mid-flight
  const tick = (t) => {
    const dt = Math.min(0.032, (t - st.last) / 1000); st.last = t; let moving = false;
    for (let k = 0; k < RN; k++) { st.vel[k] += (W * W * (st.tgt[k] - st.cur[k]) - 2 * W * st.vel[k]) * dt; st.cur[k] += st.vel[k] * dt; if (Math.abs(st.tgt[k] - st.cur[k]) > 0.003 || Math.abs(st.vel[k]) > 0.01) moving = true; }
    draw(); st.raf = moving ? requestAnimationFrame(tick) : 0;
  };
  return { aim(values, instant) {
    st.tgt = values.map((z) => Math.max(-4, Math.min(4, z ?? 0)));
    if (instant || reduce) { st.cur = st.tgt.slice(); st.vel.fill(0); draw(); } else if (!st.raf) { st.last = performance.now(); st.raf = requestAnimationFrame(tick); }
  }, draw };
}

export function initTrends({ store, loadCfg, demoTrips, demoSamples, toggleDemo }) {
  const radar = createRadar($('radar')); radar.draw();
  let sig = null, replayRaf = 0;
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

  const sysState = (sys) => {
    const worse = an.items.filter((i) => sys.keys.includes(i.key) && i.worse), other = an.items.filter((i) => sys.keys.includes(i.key) && !i.worse), proj = an.projections.filter((p) => sys.keys.includes(p.key));
    if (!an.ready) return { level: '', note: 'Learning' };
    if (worse.length) return { level: 'watch', note: `Changed ${day(worse[0].since)}` };
    if (proj.length) return { level: proj[0].level, note: `Limit in about ${proj[0].weeks} weeks` };
    if (other.length) return { level: 'info', note: `Improved ${day(other[0].since)}` };
    return { level: 'good', note: 'Normal' };
  };

  function setIdx(i) {
    if (!sig) return;
    $('scrub').value = i; radar.aim(sig.values[i]);
    $('sdate').textContent = day(sig.ids[i]);
    const rows = AXES.map((ax, k) => ({ label: ax.label, z: sig.values[i][k] })).filter((r) => r.z != null && r.z > 1.5).sort((a, b) => b.z - a.z).slice(0, 3);
    $('sread').innerHTML = rows.length ? rows.map((r, n) => `<li data-level="${r.z > 4 ? 'alert' : r.z > 2.5 ? 'watch' : 'info'}" style="--i:${n}"><span>${r.label}</span><b>+${r.z.toFixed(1)}σ</b></li>`).join('') : '<li><span>Every system is inside its normal scatter</span></li>';
  }
  const stopReplay = () => { cancelAnimationFrame(replayRaf); replayRaf = 0; };
  function replay() {
    if (!sig) return; stopReplay();
    const n = sig.ids.length, t0 = performance.now(), dur = Math.min(7000, 240 * n);
    const step = (t) => { const p = Math.min(1, (t - t0) / dur), e = 1 - (1 - p) ** 2; setIdx(Math.round(e * (n - 1))); replayRaf = p < 1 ? requestAnimationFrame(step) : 0; };
    replayRaf = requestAnimationFrame(step);
  }

  function renderHorizon() {
    const items = [...an.hypotheses.map((h) => ({ kind: 'now', level: h.level, work: h.work, why: h.title, when: h.when, z: h.z })), ...an.projections.map((p) => ({ kind: 'eta', level: p.level, work: p.work, why: p.title, weeks: p.weeks, lo: p.lo, hi: p.hi }))]
      .sort((a, b) => (a.kind === 'now' ? (a.when === 'Now' ? -2 : -1) : a.weeks) - (b.kind === 'now' ? (b.when === 'Now' ? -2 : -1) : b.weeks));
    if (!items.length) { $('horizon').innerHTML = `<p class="dim pad">${an.ready ? 'Nothing is queued. When the data points to work, it shows here with a time window.' : 'Likely work appears here once there are 10 trips.'}</p>`; return; }
    const pc = (w) => `${Math.min(100, (w / 26) * 100).toFixed(2)}%`;
    $('horizon').innerHTML = `<div class="hz"><div class="hz-axis"><div></div><div>${[['Now', 0], ['4 wk', 4], ['12 wk', 12], ['26 wk', 26]].map(([l, w]) => `<span style="left:${pc(w)}">${l}</span>`).join('')}</div></div>` +
      items.map((it, i) => `<div class="hz-row" style="--i:${i}"><div class="hz-l"><h4></h4><p></p></div><div class="hz-t" data-level="${it.level}">${[4, 12].map((w) => `<i class="g" style="left:${pc(w)}"></i>`).join('')}` +
        (it.kind === 'eta' ? `<i class="hz-bar" style="left:${pc(it.lo)};width:${(((it.hi - it.lo) / 26) * 100).toFixed(2)}%"></i><b class="hz-dot" style="left:${pc(it.weeks)}"></b>` : `<b class="hz-dot" style="left:0"></b><span class="hz-when">${it.when === 'Now' ? 'Have it looked at now' : 'Soon'}</span>`) + `</div></div>`).join('') + `</div>`;
    $('horizon').querySelectorAll('.hz-row').forEach((n, i) => { n.querySelector('h4').textContent = items[i].work; n.querySelector('p').textContent = items[i].kind === 'eta' ? `${items[i].why}. Likely window: ${items[i].lo} to ${items[i].hi} weeks.` : items[i].why; });
  }

  function renderFindings() {
    const found = [...an.items, ...an.projections], top = an.hypotheses[0], demo = demoTrips().length > 0;
    let title, sub, level, chip;
    if (!trips.length) { title = 'No trips yet'; sub = `Trends appear once you have driven a few times. To see how it works now, choose Show demo data. ${note}`; level = ''; chip = 'Standing by'; }
    else if (!an.ready) { title = 'Still learning your truck'; sub = `${trips.length} of 10 trips so far. After 10, this learns what is normal at each air temperature, load and speed, and tells you when something moves.`; level = 'info'; chip = 'Learning'; }
    else if (top) { const it = an.items.find((i) => top.keys.includes(i.key)); title = top.title; sub = `Since ${day(it.since)}, across ${an.n} trips and compared with what is normal for your truck at the same air temperature, load and speed.`; level = 'watch'; chip = 'Needs attention'; }
    else if (!found.length) { title = 'Nothing unusual'; sub = `Across ${an.n} trips, every system is where the conditions say it should be. Weather and driving style are already accounted for.`; level = 'good'; chip = 'All normal'; }
    else { title = 'Nothing has changed, one thing to watch'; sub = `Across ${an.n} trips, compared with what is normal for your truck at the same air temperature, load and speed.`; level = 'info'; chip = 'Watching'; }
    $('fTitle').textContent = title; $('fSub').textContent = (demo ? 'Demo data: 28 invented trips over 12 weeks. ' : '') + sub + (note ? ' ' + note : '');
    $('heroChip').textContent = chip; if (level) $('hero').dataset.level = level; else delete $('hero').dataset.level;
    $('demo').textContent = demo ? 'Hide demo data' : 'Show demo data';
    $('sysbar').innerHTML = SYS.map((sy, i) => { const st = sysState(sy); return `<div class="sg"${st.level ? ` data-level="${st.level}"` : ''} style="--i:${i}"><i></i><span>${sy.label}</span><small>${st.note}</small></div>`; }).join('');
    // signature + scrubber
    stopReplay(); sig = signature(an, trips);
    const has = !!sig && sig.ids.length > 1;
    $('scrub').disabled = $('play').disabled = !has; $('scrub').max = has ? sig.ids.length - 1 : 0;
    $('ticks').innerHTML = has ? an.items.filter((i) => i.cp != null).map((i) => { const k = sig.ids.findIndex((id) => id >= i.since); return `<i class="tick" title="${i.label} changed" style="left:${((k / (sig.ids.length - 1)) * 100).toFixed(1)}%"></i>`; }).join('') : '';
    if (has) setIdx(sig.ids.length - 1); else { radar.aim(Array(RN).fill(0), true); $('sdate').textContent = ''; $('sread').innerHTML = '<li><span>The signature appears after 10 trips</span></li>'; }
    renderHorizon();
    $('findings').innerHTML = found.map((f) => `<div class="row2" data-level="${f.level}"><i class="st"></i><div><h3></h3><p></p></div>${f.a ? resSvg(f) : '<span></span>'}</div>`).join('');
    $('findings').querySelectorAll('.row2').forEach((n, i) => { n.querySelector('h3').textContent = found[i].title; n.querySelector('p').textContent = found[i].detail; });
    $('hyps').innerHTML = an.hypotheses.length ? an.hypotheses.map(() => `<div class="hyp"><h4></h4><p></p><small></small></div>`).join('') : '';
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
    renderFindings();
    if (last) {
      const drift = an.items.filter((i) => i.worse).map((i) => ({ message: `${i.title}. ${i.detail}` })), rep = tripDebrief(last, typicalOf(trips.filter((t) => t.id !== last.id)), drift);
      $('health').innerHTML = `<h2>Last trip, ${new Date(last.id).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</h2><ul class="lines">${rep.lines.map(li).join('')}</ul>`;
    } else $('health').innerHTML = '';
    const miles = rows.reduce((a, t) => a + (t.miles || 0), 0);
    $('kpis').innerHTML = [[rows.length, 'trips'], [miles.toFixed(0), 'miles'], [rows.filter((t) => t.alerts.length).length, 'trips with alerts']].map(([n, l]) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`).join('');
    $('multiples').innerHTML = M.map((m) => mrow(m, rows)).join('');
    $('metric').innerHTML = M.map((m) => `<option value="${m.key}"${m.key === metric ? ' selected' : ''}>${m.label}${bad(m.key) ? ' (changed)' : ''}</option>`).join('');
    $('range').querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.d) === range));
    const sysOf = (k) => SYS.find((x) => x.keys.includes(k))?.label;
    $('list').innerHTML = [...rows].reverse().map((s) => {
      const flagged = an.items.filter((i) => i.worse && i.kind === 'step' && s.id >= i.since).map((i) => sysOf(i.key)).filter(Boolean)[0];
      const chip = s.alerts.some((a) => !a.endsWith('watch')) ? ['alert', 'Alert'] : s.alerts.length ? ['watch', 'Watch'] : flagged ? ['watch', flagged] : ['good', 'Normal'], mins = Math.max(1, Math.round((s.end - s.start) / 60000));
      return `<button class="tcard${s.id === selected ? ' on' : ''}" data-id="${s.id}"><span class="td"><b>${day(s.id)}</b><small>${new Date(s.id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></span><span class="tm">${s.miles} mi<small>${mins} min</small></span><span class="chip" data-level="${chip[0]}">${chip[1]}</span></button>`;
    }).join('') || '<p class="dim pad">No trips in this range.</p>';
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
    if (!quiet) $('list').querySelectorAll('.tcard').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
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

  $('scrub').oninput = (e) => { stopReplay(); setIdx(Number(e.target.value)); };
  $('play').onclick = replay;
  $('demo').onclick = async () => { toggleDemo(); selected = null; $('detail').classList.add('hidden'); await refresh(); };
  $('list').onclick = (e) => { const b = e.target.closest('.tcard'); if (b) openTrip(b.dataset.id); };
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
