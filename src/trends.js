// Diagnostics: a mission-console summary (cases, repair plan, subsystems) with a drill-down sheet behind every number.
import { fetchSummaries, fetchTrip } from './sync.js';
import { analyze, MODELS, AXES, signature } from './analysis.js';
import { tripDebrief, typicalOf } from './insights.js';
import { LIMITS } from './rules.js';
import { KINDS, schedule, odometer, milesPerWeek, addServiceContext, statusLevel } from './maintenance.js';
import { buildCases, repairPlan, systemStatus, SYSTEMS, STATUS, systemOf } from './diagnose.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const C = { info: '#2997ff', watch: '#ff9f0a', alert: '#ff453a', text: '#f5f5f7', dim: '#86868b', grid: 'rgba(255,255,255,.08)' };
const M = [...MODELS, { key: 'avgAtfF', label: 'Average transmission fluid temperature', unit: '°F', d: 0 }, { key: 'peakAtfF', label: 'Peak transmission fluid temperature', unit: '°F', d: 0 }, { key: 'miles', label: 'Distance', unit: 'mi', d: 1 }];
const STATS = [['miles', 'Miles', 1], ['warmupMin', 'Warm-up (min)', 1], ['peakAtfF', 'Peak trans fluid °F', 0], ['avgAtfF', 'Avg trans fluid °F', 0],
  ['peakCoolantF', 'Peak coolant °F', 0], ['keyOnVolts', 'Battery at start V', 2], ['avgChargeVolts', 'Charging V', 2], ['warmIdleRpm', 'Warm idle rpm', 0],
  ['idleTrimB1', 'Idle trim B1 %', 1], ['idleTrimB2', 'Idle trim B2 %', 1], ['cruiseTrimB1', 'Highway trim B1 %', 1], ['cruiseTrimB2', 'Highway trim B2 %', 1], ['mpg', 'mpg (est.)', 1]];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const fmt = (v, d) => (v == null ? '--' : v.toFixed(d));
const day = (id) => new Date(id).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const fmtDay = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const words = (n) => WORDS[n] ?? String(n);
const windowText = (w) => (w[1] <= 0 ? 'Now' : `T−${w[0]} to ${w[1]} wk`);
const axis = () => ({ stroke: C.dim, font: '12px -apple-system, Inter, system-ui', grid: { stroke: C.grid, width: 1 }, ticks: { show: false }, size: 46 });
const fade = (rgb) => (u) => { if (!Number.isFinite(u.bbox?.height)) return `rgba(${rgb},.3)`; /* legend asks before the chart has a size */ const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height); g.addColorStop(0, `rgba(${rgb},.32)`); g.addColorStop(1, `rgba(${rgb},0)`); return g; };
const spark = (vals, w = 120, h = 26) => {
  const v = vals.filter((x) => x != null).slice(-30); if (v.length < 2) return '';
  const lo = Math.min(...v), r = Math.max(...v) - lo || 1;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${v.map((x, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * w).toFixed(1)} ${(h - 2 - ((x - lo) / r) * (h - 4)).toFixed(1)}`).join('')}"/></svg>`;
};

// ---- signature plot ----
const RN = AXES.length, RR = 120, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const pol = (k, r) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / RN; return [r * Math.cos(a), r * Math.sin(a)]; };
const rad = (b) => RR * Math.max(0, Math.min(1, 0.5 + b * 0.125)); // b = 0 (normal) sits at half radius, +4 scatters at the rim
const NS = 'http://www.w3.org/2000/svg';
const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent?.append(e); return e; };

// Eight systems around a circle, outward = worse than this truck's normal. Springs move it, so scrubbing never jumps.
function createRadar(svg) {
  [4, 0, -2].forEach((b, i) => mk('circle', { r: rad(b), class: i === 1 ? 'ring base' : 'ring' }, svg));
  mk('circle', { r: rad(2), class: 'ring watch' }, svg);
  for (let k = 0; k < RN; k++) {
    const [x, y] = pol(k, RR + 6); mk('path', { class: 'spoke', d: `M0 0L${x.toFixed(1)} ${y.toFixed(1)}` }, svg);
    const [lx, ly] = pol(k, RR + 22), t = mk('text', { x: lx.toFixed(1), y: (ly + 3).toFixed(1), 'text-anchor': Math.abs(lx) < 6 ? 'middle' : lx > 0 ? 'start' : 'end', 'data-go': `sys:${systemOf(AXES[k].keys[0])}` }, svg); t.textContent = AXES[k].label;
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

export function initTrends({ store, loadCfg, demoTrips, demoSamples, toggleDemo, service, addService }) {
  const radar = createRadar($('radar')); radar.draw();
  let sig = null, replayRaf = 0, maint = [], odo = null, mpw = null, svcLog = { entries: [] }, cases = [], plan = [];
  let trips = [], range = 0, an = analyze([]), cache = {}, note = '';
  try { cache = JSON.parse(localStorage.getItem('monitor.cache') || '{}'); } catch { /* private window */ }
  const visible = () => (range ? trips.filter((t) => Date.parse(t.id) > Date.now() - range * 864e5) : trips);
  const entries = () => svcLog.entries ?? [];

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
    svcLog = service();
    odo = odometer(entries(), trips, svcLog.reading); mpw = milesPerWeek(entries(), trips); maint = schedule(entries(), odo, Date.now(), mpw);
    an = addServiceContext(analyze(trips), entries()); // always on the full history: the range only changes what is drawn
    cases = buildCases({ an, maint, entries: entries(), odo }); plan = repairPlan(cases, maint, odo);
    render();
    if (!$('sheet').hidden && stack.length) show(stack.at(-1), false); // keep an open sheet current
  }

  // ---------- main console ----------
  function render() {
    const demo = demoTrips().length > 0, action = cases.filter((c) => c.severity === 'action'), watch = cases.filter((c) => c.severity === 'watch');
    $('mTitle').textContent = !cases.length ? (trips.length || entries().length ? 'All systems nominal' : 'Standing by')
      : action.length ? `${words(action.length)} ${action.length === 1 ? 'item needs' : 'items need'} attention` : `${words(watch.length)} ${watch.length === 1 ? 'thing' : 'things'} to keep an eye on`;
    $('mSub').textContent = (demo ? 'Demo data, invented. ' : '') + (cases.length
      ? `Likely work: ${cases.slice(0, 4).map((c) => c.repair.charAt(0).toLowerCase() + c.repair.slice(1)).join('; ')}${cases.length > 4 ? `; and ${cases.length - 4} more` : ''}.`
      : an.ready ? `Across ${an.n} trips and your service record, nothing points to a problem.` : `${trips.length} of 10 trips toward a driving baseline. ${entries().length ? 'Service record loaded.' : 'Add your service record to track maintenance.'}`) + (note ? ` ${note}` : '');
    const dataCases = cases.filter((c) => c.source === 'data'), svcCases = cases.filter((c) => c.source === 'record');
    $('tele').innerHTML = [
      ['Anomalies', dataCases.length, dataCases.length ? 'action' : '', dataCases[0] ? `case:${dataCases[0].id}` : 'archive'],
      ['Service due', svcCases.length, svcCases.some((c) => c.severity === 'action') ? 'action' : svcCases.length ? 'watch' : '', 'service:'],
      ['Next visit', plan[0]?.when ?? '--', plan[0]?.id === 'now' ? 'watch' : '', plan[0]?.jobs[0] ? goOf(plan[0].jobs[0].ref) : 'service:'],
      ['Odometer', odo ? odo.miles.toLocaleString('en-US') : '--', '', 'service:'],
    ].map(([l, v, sev, go], i) => `<button data-go="${esc(go)}"${sev ? ` data-sev="${sev}"` : ''} style="--i:${i}"><span class="kick">${l}</span><b>${esc(v)}</b></button>`).join('');

    let na = 0, ns = 0;
    $('cases').innerHTML = cases.length ? cases.slice(0, 4).map((c, i) => caseCard(c, c.source === 'data' ? `Anomaly ${String(++na).padStart(2, '0')}` : `Service ${String(++ns).padStart(2, '0')}`, i)).join('')
      + (cases.length > 4 ? `<button class="btn link more" data-go="cases">All ${cases.length} cases</button>` : '')
      : `<p class="note">${an.ready || entries().length ? 'No open cases. When the data or the record points to a problem, it shows here with the likely repair and how soon.' : 'Cases appear from your service record right away, and from the driving data after 10 trips.'}</p>${trips.length ? '' : '<button class="btn link more" data-act="demo">Show demo data</button>'}`;

    $('plan').innerHTML = plan.length ? plan.map((v, i) => {
      const sev = v.jobs.some((j) => j.severity === 'action') ? 'action' : v.jobs.some((j) => j.severity === 'watch') ? 'watch' : v.jobs.some((j) => j.severity === 'info') ? 'info' : 'good';
      return `<div class="visit" data-sev="${sev}" style="--i:${i}"><span class="v-when">${esc(v.when)}</span><h3>${esc(v.title)}</h3><p>${esc(v.sub)}</p><ul class="jobs">${v.jobs.map((j) => `<li><button data-go="${esc(goOf(j.ref))}"><span class="lamp" data-sev="${j.severity}"></span>${esc(j.label)}${j.meta ? `<small>${esc(j.meta)}</small>` : ''}</button></li>`).join('')}</ul></div>`;
    }).join('') : '<p class="note">Nothing scheduled yet. Add a service record with an odometer reading to plan visits.</p>';

    $('board').innerHTML = SYSTEMS.map((s, i) => tile(s, i)).join('');
    renderSignature();
  }

  const goOf = (ref) => (ref.type === 'case' ? `case:${ref.id}` : ref.type === 'measure' ? `measure:${ref.key}` : ref.type === 'trip' ? `trip:${ref.id}` : `service:${ref.kind ?? ''}`);
  function caseCard(c, kick, i) {
    const kinds = [...new Set(c.evidence.map((e) => e.kind))];
    return `<button class="case" data-sev="${c.severity}" data-go="case:${esc(c.id)}" style="--i:${i}">
      <div class="case-top"><span class="lamp"></span><span class="kick">${esc(kick)} / ${esc(SYSTEMS.find((s) => s.id === c.system)?.label ?? '')}</span><span class="conf">Confidence ${c.confidence.toLowerCase()}</span></div>
      <h3>${esc(c.title)}</h3><p>${esc(c.summary)}</p>
      <dl class="facts"><div><dt>Likely repair</dt><dd>${esc(c.repair)}</dd></div><div><dt>Timeline</dt><dd>${windowText(c.window)}</dd></div><div><dt>Evidence</dt><dd>${c.evidence.length} ${c.evidence.length === 1 ? 'source' : 'sources'}</dd><small>${esc(kinds.join(', '))}</small></div></dl></button>`;
  }

  // One headline reading per system, with how it compares to expected.
  function tileReading(s) {
    if (s.id === 'chassis') {
      const m = entries().filter((e) => e.measurements?.brakePad32 != null).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
      return m ? { v: `${m.measurements.brakePad32}/32`, u: 'in pads', sub: `Measured ${fmtDay(m.date)}`, sp: '' } : { v: '--', u: '', sub: 'No measurements on record', sp: '' };
    }
    const meta = M.find((x) => x.key === s.metric), vals = trips.map((t) => t[s.metric]).filter((x) => x != null), mod = an.models[s.metric];
    if (!vals.length) return { v: '--', u: '', sub: 'No driving data yet', sp: '' };
    const r = mod?.rows.at(-1)?.resid;
    return { v: vals.at(-1).toFixed(meta.d), u: meta.unit, sub: r != null ? `${r >= 0 ? '+' : ''}${r.toFixed(meta.d)} vs expected` : meta.label, sp: spark(vals) };
  }
  function tile(s, i) {
    const st = systemStatus(s, cases, maint, an), rd = tileReading(s);
    return `<button class="tile2" data-sev="${st.sev}" data-go="sys:${s.id}" style="--i:${i}"><span class="kick">Sys ${String(i + 1).padStart(2, '0')}</span><h3>${esc(s.label)}</h3><span class="state"><i class="lamp"></i>${STATUS[st.sev]}</span><b class="tv">${esc(rd.v)}<small>${esc(rd.u)}</small></b><small>${esc(rd.sub)}</small>${rd.sp}</button>`;
  }

  // ---------- signature ----------
  function setIdx(i) {
    if (!sig) return;
    $('scrub').value = i; radar.aim(sig.values[i]);
    $('sdate').textContent = day(sig.ids[i]);
    const rows = AXES.map((ax, k) => ({ label: ax.label, k, z: sig.values[i][k] })).filter((r) => r.z != null && r.z > 1.5).sort((a, b) => b.z - a.z).slice(0, 3);
    $('sread').innerHTML = rows.length ? rows.map((r, n) => `<li data-level="${r.z > 4 ? 'alert' : r.z > 2.5 ? 'watch' : 'info'}" style="--i:${n}"><span>${esc(r.label)}</span><b>+${r.z.toFixed(1)}σ</b></li>`).join('') : '<li><span>Every system is inside its normal scatter</span></li>';
  }
  const stopReplay = () => { cancelAnimationFrame(replayRaf); replayRaf = 0; };
  function replay() {
    if (!sig) return; stopReplay();
    const n = sig.ids.length, t0 = performance.now(), dur = Math.min(7000, 240 * n);
    const step = (t) => { const p = Math.min(1, (t - t0) / dur), e = 1 - (1 - p) ** 2; setIdx(Math.round(e * (n - 1))); replayRaf = p < 1 ? requestAnimationFrame(step) : 0; };
    replayRaf = requestAnimationFrame(step);
  }
  function renderSignature() {
    stopReplay(); sig = signature(an, trips);
    const has = !!sig && sig.ids.length > 1;
    $('scrub').disabled = $('play').disabled = !has; $('scrub').max = has ? sig.ids.length - 1 : 0;
    $('ticks').innerHTML = has ? an.items.filter((i) => i.cp != null).map((i) => { const k = sig.ids.findIndex((id) => id >= i.since); return `<i class="tick" title="${esc(i.label)} changed" style="left:${((k / (sig.ids.length - 1)) * 100).toFixed(1)}%"></i>`; }).join('') : '';
    if (has) setIdx(sig.ids.length - 1); else { radar.aim(Array(RN).fill(0), true); $('sdate').textContent = ''; $('sread').innerHTML = '<li><span>The signature appears after 10 trips</span></li>'; }
  }

  // ---------- drill-down sheet: a stack of views, Back walks up it ----------
  const stack = []; let opener = null;
  function show(view, push = true) {
    if (push) stack.push(view);
    $('sheetKick').textContent = view.kick; $('sheetTitle').textContent = view.title; $('sheetBack').hidden = stack.length < 2;
    const body = $('sheetBody'); body.innerHTML = '';
    if ($('sheet').hidden) { opener = document.activeElement; $('sheet').hidden = false; requestAnimationFrame(() => { $('sheet').classList.add('open'); $('sheetClose').focus(); }); }
    view.render(body); body.closest('.panel').scrollTop = 0;
  }
  function close() {
    $('sheet').classList.remove('open'); stack.length = 0;
    setTimeout(() => { $('sheet').hidden = true; $('sheetBody').innerHTML = ''; opener?.focus?.(); }, reduce ? 200 : 450);
  }
  $('sheetClose').onclick = close; $('scrim').onclick = close;
  $('sheetBack').onclick = () => { stack.pop(); stack.length ? show(stack.at(-1), false) : close(); };
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('sheet').hidden && !$('svcDlg').open) close(); });

  // Anything with data-go opens its detail: cases, systems, measurements, trips, service items, the archive.
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-go]');
    if (!t || !(t.closest('#trends') || t.closest('#sheet'))) return;
    e.preventDefault(); go(t.getAttribute('data-go'));
  });
  $('cases').addEventListener('click', (e) => { if (e.target.closest('[data-act=demo]')) $('demoData').click(); });
  function go(spec) {
    const [type, ...rest] = spec.split(':'), arg = rest.join(':');
    if (type === 'case') { const c = cases.find((x) => x.id === arg); if (c) show(caseView(c)); }
    else if (type === 'sys') show(systemView(SYSTEMS.find((s) => s.id === arg)));
    else if (type === 'measure') show(measureView(arg));
    else if (type === 'trip') show(tripView(arg));
    else if (type === 'service') show(serviceView(arg));
    else if (type === 'archive') show(archiveView());
    else if (type === 'cases') show(casesView());
  }

  const evRows = (ev) => `<div class="evs">${ev.map((e) => `<button class="ev" data-k="${e.kind}"${e.ref ? ` data-go="${esc(goOf(e.ref))}"` : ''}><span class="ev-k">${esc(e.kind)}</span><span>${esc(e.text)}</span><span class="chev">›</span></button>`).join('')}</div>`;
  const winBar = (w, sev) => {
    const pc = (x) => `${Math.min(100, (x / 26) * 100).toFixed(1)}%`;
    return `<div class="win" data-sev="${sev}"><i class="rail"></i><i class="band" style="left:${pc(w[0])};width:calc(${pc(w[1] - w[0])} + 2px)"></i>${[0, 4, 12, 26].map((t) => `<span class="tk" style="left:${pc(t)}">${t ? `${t} wk` : 'Now'}</span>`).join('')}</div>`;
  };

  function caseView(c) {
    return { kick: `${c.source === 'data' ? 'Anomaly' : 'Service'} / ${SYSTEMS.find((s) => s.id === c.system)?.label ?? ''}`, title: c.title, render(b) {
      b.innerHTML = `<p class="lead">${esc(c.summary)}</p>
        <dl class="facts"><div><dt>Likely repair</dt><dd>${esc(c.repair)}</dd></div><div><dt>Timeline</dt><dd>${windowText(c.window)}</dd></div><div><dt>Confidence</dt><dd>${c.confidence}</dd><small>${esc(c.why)}</small></div></dl>
        ${winBar(c.window, c.severity)}
        <h4 class="sh">Evidence</h4>${evRows(c.evidence)}
        ${c.detail ? `<h4 class="sh">Reasoning</h4><p class="note">${esc(c.detail)}</p>` : ''}
        ${c.keys.filter((k) => an.models[k]).map((k) => `<h4 class="sh">${esc(M.find((m) => m.key === k)?.label ?? k)}</h4><div class="chart-sm" data-chart="${k}"></div><button class="btn link" data-go="measure:${k}">Open measurement</button>`).join('')}
        ${c.source === 'record' ? `<button class="btn primary" data-log="${esc(c.kind)}">Log this service</button>` : ''}`;
      b.querySelectorAll('[data-chart]').forEach((h) => chartInto(h, h.dataset.chart, 200));
      b.querySelector('[data-log]')?.addEventListener('click', () => openServiceForm(c.kind));
    } };
  }

  function systemView(s) {
    return { kick: 'Subsystem', title: s.label, render(b) {
      const st = systemStatus(s, cases, maint, an), sched = maint.filter((m) => s.kinds.includes(m.kind)), hist = entries().filter((e) => e.items?.some((k) => s.kinds.includes(k)));
      b.innerHTML = `<p class="lead"><span class="state" data-sev="${st.sev}" style="display:inline-flex"><i class="lamp"></i>${STATUS[st.sev]}</span></p>
        ${st.cases.length ? `<h4 class="sh">Open cases</h4>${evRows(st.cases.map((c) => ({ kind: c.severity, text: `${c.title}. Likely repair: ${c.repair}.`, ref: { type: 'case', id: c.id } })))}` : ''}
        ${s.models.length ? `<h4 class="sh">Measurements</h4><div class="mtable">${s.models.map((k) => mrow(M.find((m) => m.key === k))).join('') || '<p class="note">No driving data yet.</p>'}</div>` : ''}
        ${sched.length ? `<h4 class="sh">Schedule</h4>${evRows(sched.map((m) => ({ kind: m.status === 'conditional' ? 'schedule' : m.status, text: `${m.label}. ${m.text}`, ref: { type: 'service', kind: m.kind } })))}` : ''}
        ${hist.length ? `<h4 class="sh">History</h4>${timeline(hist)}` : ''}`;
    } };
  }

  function measureView(key) {
    const m = M.find((x) => x.key === key);
    return { kick: 'Measurement', title: m?.label ?? key, render(b) {
      const it = an.items.find((i) => i.key === key), mod = an.models[key];
      b.innerHTML = `<div class="chart-sm" id="mchart"></div><p class="note" id="mnote"></p><h4 class="sh">Recent trips</h4><div class="evs" id="mtrips"></div>`;
      chartInto($('mchart'), key, 300);
      $('mnote').textContent = mod ? `The dashed line is what to expect for each trip${mod.used.length ? `, given ${MODELS.find((q) => q.key === key).cov}` : ''}. The band is normal scatter, so a point outside it is unusual. Tap a point to open the trip.${it ? ' ' + it.detail : ''}` : 'Points are trips; the line is a 5-trip average. Tap a point to open the trip.';
      const rows = [...trips].filter((t) => t[key] != null).reverse().slice(0, 12), res = new Map((mod?.rows ?? []).map((r) => [r.id, r.resid]));
      $('mtrips').innerHTML = rows.map((t) => `<button class="ev" data-go="trip:${esc(t.id)}"><span class="ev-k">${day(t.id)}</span><span>${fmt(t[key], m.d)} ${esc(m.unit)}${res.has(t.id) ? `, ${res.get(t.id) >= 0 ? '+' : ''}${res.get(t.id).toFixed(m.d)} vs expected` : ''}</span><span class="chev">›</span></button>`).join('') || '<p class="note">No trips with this measurement yet.</p>';
    } };
  }

  function tripView(id) {
    const sum = trips.find((t) => t.id === id);
    return { kick: 'Trip', title: sum ? new Date(id).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) : 'Trip', render(b) {
      if (!sum) { b.innerHTML = '<p class="note">This trip is no longer in the history.</p>'; return; }
      const others = trips.filter((t) => t.id !== id);
      b.innerHTML = `<p class="lead">${new Date(id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, ${sum.miles} miles${sum.alerts.length ? `, alerts: ${esc(sum.alerts.join(', '))}` : ''}</p>
        <ul class="lines">${tripDebrief(sum, typicalOf(others), []).lines.map((l) => `<li data-level="${l.level}">${esc(l.text)}</li>`).join('')}</ul>
        <div class="stats">${STATS.map(([k, l, d]) => `<div class="stat"><span>${l}</span><b>${fmt(sum[k], d)}</b><small>usual ${fmt(mean(others.map((t) => t[k]).filter((v) => v != null)), d)}</small></div>`).join('')}</div>
        <div id="series"><p class="note">Loading drive data...</p></div>`;
      (async () => {
        try {
          const local = await store.getSamples(id), cfg = loadCfg();
          const samples = local.length ? local : demoSamples(id) ?? (cfg.token ? (await fetchTrip(cfg, id)).samples : []);
          if ($('series')) drawSeries($('series'), samples);
        } catch (e) { if ($('series')) $('series').innerHTML = `<p class="note">Could not load drive data (${esc(e.message)}).</p>`; }
      })();
    } };
  }

  const CHIP = { overdue: 'Overdue', unknown: 'Not on record', soon: 'Due soon', ok: 'Upcoming', conditional: 'If towing' };
  function serviceView(kind) {
    return { kick: 'Service record', title: kind && KINDS[kind] ? KINDS[kind] : kind === 'odometer' ? 'Odometer' : 'Maintenance and history', render(b) {
      const list = kind && KINDS[kind] ? maint.filter((m) => m.kind === kind) : maint, hist = kind && KINDS[kind] ? entries().filter((e) => e.items?.includes(kind)) : entries();
      b.innerHTML = `<p class="lead">${odo ? `About ${odo.miles.toLocaleString('en-US')} miles${odo.estimated ? ', estimated from the last odometer reading plus tracked trips' : ''}.${mpw ? ` About ${Math.round(mpw)} miles a week.` : ''}` : 'Add a record with an odometer reading to start tracking maintenance.'} Intervals are from Toyota's maintenance guide for this truck.</p>
        <button class="btn link" data-log="${esc(kind && KINDS[kind] ? kind : '')}">Add service</button>
        ${list.length ? `<h4 class="sh">Schedule</h4><div class="svc-list">${list.map((m) => `<div class="svc-row"><span class="chip"${statusLevel[m.status] ? ` data-level="${statusLevel[m.status]}"` : ''}>${CHIP[m.status]}</span><div><h4>${esc(m.label)}</h4><p>${esc(m.text)}</p></div>${m.status === 'conditional' ? '<span></span>' : `<button class="btn link mark" data-log="${m.kind}">Mark done</button>`}</div>`).join('')}</div>` : ''}
        <h4 class="sh">History</h4>${hist.length ? timeline(hist) : '<p class="note">No history on record yet.</p>'}`;
      b.querySelectorAll('[data-log]').forEach((x) => x.addEventListener('click', () => openServiceForm(x.dataset.log || undefined)));
    } };
  }
  const timeline = (list) => `<ol class="tl">${list.map((e) => `<li><i></i><div><span class="when">${fmtDay(e.date)}${e.odo != null ? `, ${e.approx ? 'about ' : ''}${Number(e.odo).toLocaleString('en-US')} mi` : ''}</span><h4>${esc(e.title || 'Service')}</h4><p class="items">${esc((e.items ?? []).filter((k) => k !== 'odometer').map((k) => KINDS[k] ?? k).join(', '))}</p><p class="notes">${esc(e.notes ?? '')}</p></div></li>`).join('')}</ol>`;

  function archiveView() {
    return { kick: 'Telemetry archive', title: `${trips.length} trips, ${M.length} measurements`, render(b) {
      const draw = () => {
        const rows = visible();
        b.innerHTML = `<div class="seg" id="arange">${[[30, '30 days'], [90, '90 days'], [0, 'All']].map(([d, l]) => `<button data-d="${d}"${range === d ? ' class="on"' : ''}>${l}</button>`).join('')}</div>
          <h4 class="sh">Measurements</h4><div class="mtable">${M.map((m) => mrow(m, rows)).join('')}</div>
          <h4 class="sh">Trips</h4><div>${[...rows].reverse().map((s) => `<button class="tcard" data-go="trip:${esc(s.id)}"><span class="td"><b>${day(s.id)}</b><small>${new Date(s.id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></span><span class="tm">${s.miles} mi<small>${Math.max(1, Math.round((s.end - s.start) / 60000))} min</small></span><span class="chip" data-level="${s.alerts.length ? 'watch' : 'good'}">${s.alerts.length ? `${s.alerts.length} alert${s.alerts.length > 1 ? 's' : ''}` : 'Normal'}</span></button>`).join('') || '<p class="note">No trips in this range.</p>'}</div>`;
        b.querySelector('#arange').onclick = (e) => { if (e.target.dataset.d != null) { range = Number(e.target.dataset.d); draw(); } };
      };
      draw();
    } };
  }

  function casesView() {
    return { kick: 'Diagnosis', title: `${cases.length} open cases`, render(b) { b.innerHTML = `<div class="cases">${cases.map((c, i) => caseCard(c, c.source === 'data' ? 'Anomaly' : 'Service', i)).join('')}</div>`; } };
  }

  function mrow(m, rows = visible()) {
    if (!m) return '';
    const v = rows.map((s) => s[m.key]).filter((x) => x != null);
    if (!v.length) return '';
    const mod = an.models[m.key], cur = v.at(-1), flag = an.items.some((i) => i.key === m.key && i.worse);
    const dv = mod ? mod.rows.at(-1).resid : v.length > 1 ? cur - mean(v.slice(0, -1)) : null;
    const delta = dv == null ? 'First trip' : `${dv >= 0 ? '+' : ''}${dv.toFixed(m.d)} vs ${mod ? 'expected' : 'usual'}`;
    return `<button class="mrow${flag ? ' flag' : ''}" data-go="measure:${m.key}"><span class="mn">${esc(m.label)}</span><span class="mv">${cur.toFixed(m.d)}<small>${esc(m.unit)}</small></span>${spark(v, 88, 24)}<em>${flag ? 'Changed' : delta}</em></button>`;
  }

  // With a model: each trip against what its own conditions predict, plus the normal band. Without: points and a 5-trip average.
  function chartInto(host, key, height) {
    const mod = an.models[key], it = an.items.find((i) => i.key === key);
    const pts = mod ? mod.rows : trips.filter((s) => s[key] != null).map((s) => ({ id: s.id, t: Date.parse(s.id), y: s[key] }));
    if (pts.length < 2 || !window.uPlot) { host.innerHTML = '<p class="note">Not enough trips to chart yet.</p>'; return; }
    const x = pts.map((p) => p.t / 1000), v = pts.map((p) => p.y), line = mod ? pts.map((p) => p.fit) : v.map((_, i) => mean(v.slice(Math.max(0, i - 4), i + 1)));
    const sg = mod ? mod.sigma : null, cpT = it?.cp != null ? Date.parse(it.since) / 1000 : null;
    new uPlot({
      width: host.clientWidth || 320, height, cursor: { points: { size: 10, fill: C.text } }, legend: { show: false }, axes: [axis(), axis()],
      scales: { y: { range: (_, lo, hi) => { const all = [lo, hi, ...(LIMITS[key] ?? []).map((l) => l.v), ...(sg ? line.flatMap((f) => [f - 2 * sg, f + 2 * sg]) : [])], a = Math.min(...all), b = Math.max(...all), pad = (b - a) * 0.1 || 1; return [a - pad, b + pad]; } } },
      series: [{}, { stroke: C.info, width: 0, points: { size: 7, fill: C.info, stroke: '#000', width: 2 } }, mod ? { stroke: C.text, width: 1.5, dash: [5, 5], paths: uPlot.paths.spline() } : { stroke: C.text, width: 2, fill: fade('41,151,255'), paths: uPlot.paths.spline() }],
      hooks: {
        drawClear: [(p) => {
          const { ctx } = p, { left, width, top, height: h } = p.bbox;
          if (sg) { ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); x.forEach((t, i) => ctx[i ? 'lineTo' : 'moveTo'](p.valToPos(t, 'x', true), p.valToPos(line[i] + 2 * sg, 'y', true))); for (let i = x.length - 1; i >= 0; i--) ctx.lineTo(p.valToPos(x[i], 'x', true), p.valToPos(line[i] - 2 * sg, 'y', true)); ctx.fill(); }
          for (const l of LIMITS[key] ?? []) { const y = p.valToPos(l.v, 'y', true); ctx.strokeStyle = C[l.level]; ctx.globalAlpha = 0.7; ctx.setLineDash([4, 8]); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
          if (cpT) { const cx = p.valToPos(cpT, 'x', true); ctx.strokeStyle = C.watch; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, top); ctx.lineTo(cx, top + h); ctx.stroke(); }
        }],
        ready: [(p) => { p.over.style.cursor = 'pointer'; p.over.onclick = () => { const i = p.cursor.idx; if (i != null) go(`trip:${pts[i].id}`); }; }],
      },
    }, [x, v, line], host);
  }

  function drawSeries(host, samples) {
    host.innerHTML = '';
    if (!samples.length) { host.innerHTML = '<p class="note">No second-by-second data was saved for this trip.</p>'; return; }
    const t0 = samples[0].t, x = samples.map((s) => (s.t - t0) / 60000), col = (k) => samples.map((s) => s[k]);
    const trim = (b) => samples.map((s) => (s[`stft${b}`] == null || s[`ltft${b}`] == null ? null : s[`stft${b}`] + s[`ltft${b}`]));
    const defs = [
      ['Temperatures, °F', [['Trans fluid', col('atfF'), C.info, '41,151,255'], ['Coolant', col('coolantF'), C.watch]]],
      ['Speed, mph', [['Speed', col('mph'), C.text, '245,245,247']]], ['Engine speed, rpm', [['RPM', col('rpm'), C.text]]],
      ['Battery and charging, V', [['Volts', col('volts'), C.info]]], ['Fuel trim, %', [['Bank 1', trim(1), C.info], ['Bank 2', trim(2), C.watch]]],
    ];
    for (const [title, series] of defs) {
      const card = document.createElement('div'); card.innerHTML = `<h4 class="sh">${title}</h4>`; host.append(card);
      new uPlot({
        width: card.clientWidth || 320, height: 150, axes: [axis(), axis()], scales: { x: { time: false } }, cursor: { sync: { key: 'trip' }, points: { size: 8 } }, legend: { show: series.length > 1, live: false },
        series: [{}, ...series.map(([label, , stroke, rgb]) => ({ label, stroke, width: 1.6, ...(rgb ? { fill: fade(rgb) } : {}) }))],
      }, [x, ...series.map((s) => s[1])], card);
    }
  }

  // ---------- add-service form (validated; user text is only ever rendered escaped) ----------
  function openServiceForm(kind) {
    $('sDate').value = new Date().toLocaleDateString('en-CA'); $('sOdo').value = odo ? Math.round(odo.miles) : ''; $('sTitle').value = kind && KINDS[kind] ? KINDS[kind] : ''; $('sNotes').value = '';
    $('sKinds').innerHTML = '<legend>Items</legend>' + Object.entries(KINDS).map(([k, l]) => `<label class="kind"><input type="checkbox" value="${k}"${k === kind ? ' checked' : ''}><span>${l}</span></label>`).join('');
    $('svcDlg').showModal();
  }
  $('svcDlg').onclose = async () => {
    if ($('svcDlg').returnValue !== 'save') return;
    const date = $('sDate').value, odoIn = $('sOdo').value.trim(), items = [...$('sKinds').querySelectorAll('input:checked')].map((x) => x.value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const n = odoIn === '' ? null : Math.round(Number(odoIn)); // a plausible whole number of miles, or nothing
    const entry = { date, odo: Number.isFinite(n) && n >= 0 && n < 1e6 ? n : null, items, title: $('sTitle').value.trim().slice(0, 120) || items.map((k) => KINDS[k]).join(', ') || 'Service', notes: $('sNotes').value.trim().slice(0, 1000) };
    if (items.includes('inspection')) { const d = new Date(date + 'T12:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + 2); entry.goodUntil = d.toISOString().slice(0, 10); } // DC inspections run two years
    await addService(entry); await refresh();
  };

  $('scrub').oninput = (e) => { stopReplay(); setIdx(Number(e.target.value)); };
  $('play').onclick = replay;
  $('demoData').onclick = async () => { toggleDemo(); await refresh(); $('demoData').textContent = demoTrips().length ? 'Hide demo data' : 'Show demo data'; };
  $('export').onclick = () => {
    const cols = ['id', ...STATS.map((s) => s[0]), 'alerts'];
    const csv = [cols.join(','), ...trips.map((t) => cols.map((c) => (c === 'alerts' ? `"${t.alerts.join(' ')}"` : t[c] ?? '')).join(','))].join('\n');
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: '4runner-trips.csv' });
    a.click(); URL.revokeObjectURL(a.href);
  };
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => !$('trends').classList.contains('hidden') && render(), 200); });
  return { refresh };
}
