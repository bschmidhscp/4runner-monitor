// Diagnostics: a mission-console summary (cases, repair plan, subsystems) with a drill-down sheet behind every number.
import { fetchSummaries, fetchTrip } from './sync.js';
import { analyze, MODELS, AXES, signature } from './analysis.js';
import { tripDebrief, typicalOf } from './insights.js';
import { LIMITS } from './rules.js';
import { KINDS, schedule, odometer, milesPerWeek, addServiceContext, statusLevel } from './maintenance.js';
import { buildCases, repairPlan, systemStatus, SYSTEMS, STATUS } from './diagnose.js';
import { mountTwin, SPOTS } from './twin.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const C = { info: '#2997ff', watch: '#ff9f0a', alert: '#ff453a', text: '#f5f5f7', dim: '#86868b', grid: 'rgba(255,255,255,.08)' };
const M = [...MODELS, { key: 'avgAtfF', label: 'Average transmission fluid temperature', unit: '°F', d: 0 }, { key: 'peakAtfF', label: 'Peak transmission fluid temperature', unit: '°F', d: 0 }, { key: 'miles', label: 'Distance', unit: 'mi', d: 1 }];
const STATS = [['miles', 'Miles', 1], ['warmupMin', 'Warm-up (min)', 1], ['peakAtfF', 'Peak trans fluid °F', 0], ['avgAtfF', 'Avg trans fluid °F', 0],
  ['peakCoolantF', 'Peak coolant °F', 0], ['keyOnVolts', 'Battery at start V', 2], ['avgChargeVolts', 'Charging V', 2], ['warmIdleRpm', 'Warm idle rpm', 0],
  ['idleTrimB1', 'Idle trim B1 %', 1], ['idleTrimB2', 'Idle trim B2 %', 1], ['cruiseTrimB1', 'Highway trim B1 %', 1], ['cruiseTrimB2', 'Highway trim B2 %', 1], ['mpg', 'mpg (est.)', 1]];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = (v, d) => (v == null ? '--' : v.toFixed(d));
const day = (id) => new Date(id).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const fmtDay = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const words = (n) => WORDS[n] ?? String(n);
const windowText = (w) => (w[1] <= 0 ? 'Now' : w[0] <= 0 ? `Within ${w[1]} weeks` : `In ${w[0]} to ${w[1]} weeks`);
const axis = () => ({ stroke: C.dim, font: '12px -apple-system, Inter, system-ui', grid: { stroke: C.grid, width: 1 }, ticks: { show: false }, size: 46 });
const fade = (rgb) => (u) => { if (!Number.isFinite(u.bbox?.height)) return `rgba(${rgb},.3)`; /* legend asks before the chart has a size */ const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height); g.addColorStop(0, `rgba(${rgb},.32)`); g.addColorStop(1, `rgba(${rgb},0)`); return g; };
const spark = (vals, w = 120, h = 26) => {
  const v = vals.filter((x) => x != null).slice(-30); if (v.length < 2) return '';
  const lo = Math.min(...v), r = Math.max(...v) - lo || 1;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${v.map((x, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * w).toFixed(1)} ${(h - 2 - ((x - lo) / r) * (h - 4)).toFixed(1)}`).join('')}"/></svg>`;
};

export function initTrends({ store, loadCfg, demoTrips, demoSamples, toggleDemo, service, addService }) {
  let maint = [], odo = null, mpw = null, svcLog = { entries: [] }, cases = [], plan = [];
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
    booted = true; render();
    if (!$('sheet').hidden && stack.length) show(stack.at(-1), false); // keep an open sheet current
  }

  // ---------- main console: a sentence, one timeline, two plain lists ----------
  function render() {
    const demo = demoTrips().length > 0, action = cases.filter((c) => c.severity === 'action'), watch = cases.filter((c) => c.severity === 'watch');
    $('mTitle').textContent = !cases.length ? (trips.length || entries().length ? 'All systems nominal' : 'Standing by')
      : action.length ? `${words(action.length)} ${action.length === 1 ? 'item needs' : 'items need'} attention` : `${words(watch.length)} ${watch.length === 1 ? 'thing' : 'things'} to keep an eye on`;
    $('mSub').textContent = (demo ? 'Demo data, invented. ' : '') + (cases.length
      ? `${cases.slice(0, 2).map((c) => c.title).join('. ')}.${cases.length > 2 ? ` Plus ${cases.length - 2} more below.` : ''}`
      : an.ready ? `Across ${an.n} trips and your service record, nothing points to a problem.` : `${trips.length} of 10 trips toward a driving baseline. ${entries().length ? 'Service record loaded.' : 'Add your service record to track maintenance.'}`) + (note ? ` ${note}` : '');
    $('mMeta').innerHTML = [odo ? `Odometer about ${odo.miles.toLocaleString('en-US')} mi` : null, trips.length ? `${trips.length} trips analyzed` : null, entries().length ? `${entries().length} service records` : null].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join('');
    $('tl').innerHTML = systemsTimeline();
    $('demoData').textContent = demo ? 'Hide demo data' : 'Show demo data';
    $('cases').innerHTML = cases.length ? cases.map(caseRow).join('')
      : `<p class="note">${an.ready || entries().length ? 'No open cases. When the data or the record points to a problem, it shows here with the likely repair and how soon.' : 'Cases appear from your service record right away, and from the driving data after 10 trips.'}</p>${trips.length ? '' : '<button class="btn link" data-act="demo">Show demo data</button>'}`;
    if (c2100) renderTwin();
    $('plan').innerHTML = plan.length ? plan.map((v) => `<div class="visit"><h3>${esc(v.title)}</h3><p>${esc([v.sub, v.id === 'next' && v.weeks != null ? `in about ${Math.round(v.weeks)} weeks` : null].filter(Boolean).join(', '))}</p><ul class="jobs">${v.jobs.map((j) => `<li><button data-go="${esc(goOf(j.ref))}"><span class="pd"${j.severity === 'action' || j.severity === 'watch' ? ` data-sev="${j.severity}"` : ''}></span>${esc(j.label)}${j.meta ? `<small>${esc(j.meta)}</small>` : ''}</button></li>`).join('')}</ul></div>`).join('')
      : '<p class="note">Nothing scheduled yet. Add a service record with an odometer reading to plan visits.</p>';
  }

  // ---------- 2100 view: the twin, its readouts, and the decision diagram ----------
  const q = new URLSearchParams(location.search);
  let c2100 = q.get('concept') === '2100' || (() => { try { return localStorage.getItem('monitor.c2100') === '1'; } catch { return false; } })();
  let twin = null, dgHow = null, dgKey = '';
  const SHORT = { trans: 'Fluid rise at highway', cooling: 'Warm-up', electrical: 'Battery at start', fuel: 'Economy (est.)', engine: 'Warm idle', chassis: '' };
  function readout(s) {
    const st = systemStatus(s, cases, maint, an), mod = s.metric && an.models[s.metric], m = M.find((x) => x.key === s.metric), r = mod?.rows.at(-1);
    let v = '--', unit = '', k = 'No driving data yet';
    if (r) { v = fmt(r.y, m.d); unit = m.unit; k = `${SHORT[s.id]}, ${+fmt(r.resid, m.d) > 0 ? '+' : +fmt(r.resid, m.d) < 0 ? '\u2212' : '\u00b1'}${fmt(Math.abs(r.resid), m.d)}\u00a0${m.unit} vs expected`; }
    else { const nx = maint.filter((x) => s.kinds.includes(x.kind) && x.eta != null).sort((a, b) => a.eta - b.eta)[0];
      if (nx) { v = nx.eta <= 0 ? 'Due' : String(Math.max(1, Math.round(nx.eta))); unit = nx.eta <= 0 ? '' : 'wk'; k = `Next: ${nx.label}`; } }
    const top = st.cases[0]; // the status line names the work behind it, so Action on Engine reads as the oil change, not the idle
    return { st, v, unit, k, word: st.sev === 'nominal' ? 'Nominal' : STATUS[st.sev], work: top?.repair ?? '' };
  }
  function renderTwin() {
    const info = SYSTEMS.map((s) => ({ s, ...readout(s) }));
    $('twinSpots').innerHTML = info.map(({ s, st, word, work }) => { const [x, y] = SPOTS[s.id];
      return `<button class="spot${y > 200 ? ' below' : ''}" data-go="sys:${s.id}" data-sys="${s.id}" data-sev="${st.sev}" style="left:${(x / 8).toFixed(2)}%;top:${(y / 3.3).toFixed(2)}%" aria-label="${esc(s.label)}, ${esc(word)}${work ? `: ${esc(work)}` : ''}"><i></i><span>${esc(s.label)}</span></button>`; }).join('');
    $('twinRead').innerHTML = info.map(({ s, st, v, unit, k, word, work }) => `<button class="rd" data-go="sys:${s.id}" data-sys="${s.id}"><span class="rd-n">${esc(s.label)}</span><span class="rd-v">${esc(v)}${unit ? `<small>${esc(unit)}</small>` : ''}</span><span class="rd-k">${esc(k)}</span><span class="rd-s" data-sev="${st.sev}"><b>${esc(word)}</b>${work ? ` ${esc(work)}` : ''}</span></button>`).join('');
    if (!twin) twin = mountTwin($('twin'), document.querySelector('#drive .draw'));
    twin.update(Object.fromEntries(info.map(({ s, st }) => [s.id, st.sev])));
    // The diagram is rebuilt only when its numbers change; it is laid out by the kit at its real size.
    const nVisits = plan.length, spec = { layout: 'bowtie', alt: 'Driving data, the service record, Toyota\'s schedule and trip conditions feed one condition model, which produces open cases, a repair plan and live alerts.',
      sources: [{ id: 'src-trips', label: 'Driving data', icon: 'ui:activity', sub: `${trips.length} trips` }, { id: 'src-record', label: 'Service record', icon: 'ui:wrench', sub: `${entries().length} entries` },
        { id: 'src-schedule', label: 'Toyota schedule', icon: 'ui:calendar', sub: `${maint.length} items` }, { id: 'src-cond', label: 'Conditions', icon: 'ui:thermometer', sub: 'Air, load, speed' }],
      core: { id: 'core', label: 'Condition model', icon: 'ui:cpu', sub: an.ready ? `Baseline from ${an.n} trips` : `${trips.length} of 10 trips` },
      targets: [{ id: 'out-cases', label: 'Open cases', icon: 'ui:list-checks', sub: `${cases.length} open` }, { id: 'out-plan', label: 'Repair plan', icon: 'ui:calendar', sub: `${nVisits} ${nVisits === 1 ? 'visit' : 'visits'}` },
        { id: 'out-alerts', label: 'Live alerts', icon: 'ui:gauge', sub: 'On the Drive screen' }] };
    const key = JSON.stringify(spec);
    if (key !== dgKey) { dgKey = key; import('../assets/diagrams/diagram.js').then(({ default: dg }) => { dgHow?.destroy?.(); const el = $('dgHow'); el.innerHTML = ''; dgHow = dg.mount(el, spec, { iconBase: 'assets/icons/' }); }); }
  }
  const DGGO = { 'src-trips': 'archive', 'src-cond': 'archive', 'src-record': 'service:', 'src-schedule': 'service:', 'out-cases': 'cases' };
  $('dgHow').addEventListener('click', (e) => { const id = e.target.closest('.dg-node')?.dataset.id;
    if (DGGO[id]) go(DGGO[id]); else if (id === 'out-plan') $('plan').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' }); else if (id === 'core') go('measure:' + (SYSTEMS.find((s) => s.metric && an.models[s.metric])?.metric ?? 'cruiseAtfDeltaF')); });
  let fxOn = false, booted = false; // render() needs the timeline constants below; refresh() draws the first frame
  function setView(on) {
    c2100 = on; try { localStorage.setItem('monitor.c2100', on ? '1' : '0'); } catch { /* private window */ }
    $('twin').classList.toggle('hidden', !on); $('how').classList.toggle('hidden', !on); $('viewSwap').textContent = on ? 'Classic view' : '2100 view';
    if (on) { if (booted) render(); if (!fxOn) { fxOn = true; import('../assets/effects/fx.js').then(({ default: fx }) => fx.mount($('twinFx'), 'contour-lines', { seed: 4, params: { opacity: 0.2, tint: 0.35, speed: 0.01, calm: 0, edge: 0.8, levels: 20 } })).catch(() => {}); } }
  }
  $('viewSwap').onclick = () => setView(!c2100);
  setView(c2100);

  const goOf = (ref) => (ref.type === 'case' ? `case:${ref.id}` : ref.type === 'measure' ? `measure:${ref.key}` : ref.type === 'trip' ? `trip:${ref.id}` : `service:${ref.kind ?? ''}`);
  const SEVWORD = { action: 'Action', watch: 'Watch', info: 'Note' };
  const caseRow = (c, i) => `<button class="crow" data-go="case:${esc(c.id)}" style="--i:${i}"><span class="cs" data-sev="${c.severity}">${SEVWORD[c.severity]}</span><span class="ct"><b>${esc(c.title)}</b><small>${esc(c.summary)}</small></span><span class="cr">${esc(c.repair)}<small>${windowText(c.window)}, ${c.confidence.toLowerCase()} confidence</small></span></button>`;

  // Lanes per subsystem: the past 12 weeks of trips (colored only where a trip ran outside normal), Now, then 26 weeks of projected work.
  const PAST = 12, FUT = 26, WEEK = 7 * 864e5;
  const AXMAP = { trans: ['Transmission'], cooling: ['Coolant peak', 'Warm-up'], electrical: ['Battery', 'Charging'], fuel: ['Fuel trim', 'Economy'], engine: ['Idle'], chassis: [] };
  function systemsTimeline() {
    // A thumb cannot pick one 2px trip tick, so on a phone each lane is one target that opens its subsystem; on a desktop every mark is clickable.
    const fine = innerWidth > 700, B = fine ? 'button' : 'span', GO = fine ? 'data-go' : 'data-at';
    const now = Date.now(), t0 = now - PAST * WEEK, span = (PAST + FUT) * WEEK, pct = (t) => ((t - t0) / span) * 100, xs = (t) => `${pct(t).toFixed(2)}%`, nowX = xs(now);
    const ticks = []; const m = new Date(t0); m.setDate(1); m.setHours(12, 0, 0, 0); m.setMonth(m.getMonth() + 1);
    for (; m.getTime() < now + FUT * WEEK; m.setMonth(m.getMonth() + 1)) if (Math.abs(m.getTime() - now) > 1.6 * WEEK) ticks.push(m.getTime());
    const sig = signature(an, trips), idx = new Map((sig?.ids ?? []).map((id, k) => [id, k]));
    const rows = SYSTEMS.map((s, i) => {
      const st = systemStatus(s, cases, maint, an), axes = AXMAP[s.id].map((l) => AXES.findIndex((a) => a.label === l));
      const pastTrips = s.models.length ? trips.filter((t) => Date.parse(t.id) >= t0) : [];
      const marks = pastTrips.map((t) => {
        const k = idx.get(t.id), z = k == null ? null : Math.max(...axes.map((a) => sig.values[k][a] ?? -9));
        const sev = z > 4 ? 'action' : z > 2.5 ? 'watch' : '';
        return `<${B} class="mk"${sev ? ` data-sev="${sev}"` : ''} style="left:${xs(Date.parse(t.id))}" ${GO}="trip:${esc(t.id)}" title="${esc(day(t.id))}${z != null ? `, ${z >= 0 ? '+' : ''}${z.toFixed(1)}σ from normal` : ''}"><i></i></${B}>`;
      }).join('');
      const hist = entries().filter((e) => e.items?.some((k) => s.kinds.includes(k)) && Date.parse(e.date) >= t0).map((e) => `<${B} class="mk svc" style="left:${xs(Date.parse(e.date + 'T12:00:00Z'))}" ${GO}="service:${esc(e.items.find((k) => s.kinds.includes(k)))}" title="${esc(e.title)}, ${esc(fmtDay(e.date))}"><i></i></${B}>`).join('');
      const mine = cases.filter((c) => c.system === s.id), caseKinds = new Set(mine.map((c) => c.kind).filter(Boolean));
      const future = mine.map((c) => {
        if (c.window[1] <= 0) return `<${B} class="od" data-sev="${c.severity}" style="left:${nowX}" ${GO}="case:${esc(c.id)}" title="${esc(c.title)}"></${B}><span class="wl" style="left:calc(${nowX} + 8px)">${esc(c.repair)}, now</span>`;
        const a = pct(now + Math.max(0, c.window[0]) * WEEK), b = pct(now + Math.min(FUT, c.window[1]) * WEEK);
        return `<${B} class="win2" data-sev="${c.severity}" style="left:${a.toFixed(2)}%;width:${(b - a).toFixed(2)}%" ${GO}="case:${esc(c.id)}" title="${esc(c.title)}"></${B}><span class="wl" style="left:calc(${a.toFixed(2)}% + ${c.window[0] <= 0 ? 8 : 2}px)">${esc(c.repair)}</span>`;
      }).join('');
      const sched = maint.filter((x) => s.kinds.includes(x.kind) && (x.status === 'soon' || x.status === 'ok') && x.eta != null && x.eta <= FUT && !caseKinds.has(x.kind))
        .map((x) => `<${B} class="sched" style="left:${xs(now + x.eta * WEEK)}" ${GO}="service:${x.kind}" title="${esc(x.label)}: ${esc(x.text)}"></${B}>`).join('');
      const word = st.sev === 'nominal' ? 'Nominal' : STATUS[st.sev];
      return `<div class="tl-row" style="--i:${i}"><button class="tl-name" data-go="sys:${s.id}"><b>${esc(s.label)}</b><small${st.sev === 'nominal' || st.sev === 'nodata' ? '' : ` data-sev="${st.sev}"`}>${word}</small></button><div class="tl-track"${fine ? '' : ` data-go="sys:${s.id}"`}><i class="past" style="width:${nowX}"></i><i class="base"></i>${marks}${hist}${sched}${future}<i class="nowline" style="left:${nowX}"></i></div></div>`;
    }).join('');
    return `<div class="tl-axis"><div></div><div class="ax">${ticks.map((t, i) => `<span${i % 2 || Math.abs(t - now) < 6 * WEEK ? ' class="alt"' : ''} style="left:${xs(t)}">${new Date(t).toLocaleDateString('en-US', { month: 'short' })}</span>`).join('')}<span class="now" style="left:${nowX}">Now</span></div></div>${rows}`;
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

  const KIND = { data: 'Data', record: 'Record', schedule: 'Schedule', projection: 'Trend', action: 'Action', watch: 'Watch', info: 'Note', overdue: 'Overdue', unknown: 'Not on record', soon: 'Due soon', ok: 'Upcoming', conditional: 'If towing' };
  const evRows = (ev) => `<div class="evs">${ev.map((e) => `<button class="ev" data-k="${e.kind}"${e.ref ? ` data-go="${esc(goOf(e.ref))}"` : ''}><span class="ev-k">${esc(KIND[e.kind] ?? e.kind)}</span><span>${esc(e.text)}</span><span class="chev">›</span></button>`).join('')}</div>`;
  const winBar = (w, sev) => {
    const pc = (x) => `${Math.min(100, (x / 26) * 100).toFixed(1)}%`;
    return `<div class="win" data-sev="${sev}"><i class="rail"></i><i class="band" style="left:${pc(w[0])};width:calc(${pc(w[1] - w[0])} + 2px)"></i>${[0, 4, 12, 26].map((t) => `<span class="tk" style="left:${pc(t)}">${t ? `${t} wk` : 'Now'}</span>`).join('')}</div>`;
  };

  function caseView(c) {
    return { kick: `${c.source === 'data' ? 'Anomaly' : 'Service'} / ${SYSTEMS.find((s) => s.id === c.system)?.label ?? ''}`, title: c.title, render(b) {
      b.innerHTML = `<p class="sheet-lead">${esc(c.summary)}</p>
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
      b.innerHTML = `<p class="sheet-lead"><span class="state" data-sev="${st.sev}">${STATUS[st.sev]}</span></p>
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
      b.innerHTML = `<p class="sheet-lead">${new Date(id).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, ${sum.miles} miles${sum.alerts.length ? `, alerts: ${esc(sum.alerts.join(', '))}` : ''}</p>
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
      b.innerHTML = `<p class="sheet-lead">${odo ? `About ${odo.miles.toLocaleString('en-US')} miles${odo.estimated ? ', estimated from the last odometer reading plus tracked trips' : ''}.${mpw ? ` About ${Math.round(mpw)} miles a week.` : ''}` : 'Add a record with an odometer reading to start tracking maintenance.'} Intervals are from Toyota's maintenance guide for this truck.</p>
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
    return { kick: 'Diagnosis', title: `${cases.length} open cases`, render(b) { b.innerHTML = `<div>${cases.map(caseRow).join('')}</div>`; } };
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
