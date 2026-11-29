// The mechanic: turns driving findings, the service record and Toyota's schedule into cases
// (likely problem, likely repair, timeline, confidence, evidence) and a plan of shop visits.
import { MODELS } from './analysis.js';
import { KINDS, last } from './maintenance.js';

const DAY = 864e5;
const fmtDate = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const mi = (n) => `${Math.round(n).toLocaleString('en-US')} mi`;

export const SYSTEMS = [
  { id: 'trans', label: 'Transmission', models: ['cruiseAtfDeltaF'], kinds: ['atf', 'propshaft', 'diff'], metric: 'cruiseAtfDeltaF' },
  { id: 'cooling', label: 'Cooling', models: ['peakCoolantF', 'warmupMin'], kinds: ['coolant'], metric: 'warmupMin' },
  { id: 'electrical', label: 'Electrical', models: ['keyOnVolts', 'avgChargeVolts'], kinds: ['battery'], metric: 'keyOnVolts' },
  { id: 'fuel', label: 'Fuel and air', models: ['idleTrimB1', 'idleTrimB2', 'cruiseTrimB1', 'cruiseTrimB2', 'mpg'], kinds: ['engineAir'], metric: 'mpg' },
  { id: 'engine', label: 'Engine', models: ['warmIdleRpm'], kinds: ['oil', 'plugs', 'belts', 'inspection'], metric: 'warmIdleRpm' },
  { id: 'chassis', label: 'Chassis', models: [], kinds: ['rotate', 'tires', 'align', 'brakeCheck', 'brakes', 'cabin', 'wipers'], metric: null },
];
export const systemOf = (k) => SYSTEMS.find((s) => s.models.includes(k) || s.kinds.includes(k))?.id ?? 'engine';

// Which service history bears on which measurement.
const RELATED = { cruiseAtfDeltaF: ['atf'], keyOnVolts: ['battery'], avgChargeVolts: ['battery'], peakCoolantF: ['coolant'], warmupMin: ['coolant'], mpg: ['rotate', 'align', 'tires'], idleTrimB1: ['engineAir'], idleTrimB2: ['engineAir'], cruiseTrimB1: ['engineAir'], cruiseTrimB2: ['engineAir'] };
const REPAIR = { oil: 'Engine oil and filter (0W-20)', rotate: 'Rotate tires and check tread depth', inspection: 'Emissions inspection', cabin: 'Replace cabin air filter', engineAir: 'Replace engine air filter', propshaft: 'Lubricate and re-torque propeller shaft', brakeCheck: 'Measure brake pads and rotors', belts: 'Inspect drive belts', coolant: 'Replace engine coolant', plugs: 'Replace spark plugs' };

function recordEvidence(keys, entries, maint, odo) {
  const kinds = [...new Set(keys.flatMap((k) => RELATED[k] ?? []))], ev = [];
  for (const k of kinds) {
    const l = last(entries, k);
    ev.push({ kind: 'record', text: l ? `${KINDS[k]}: last on record ${fmtDate(l.date)}${l.odo != null ? ` at ${mi(l.odo)}` : ''}.` : `${KINDS[k]}: none on record.`, ref: { type: 'service', kind: k } });
  }
  if (keys.includes('cruiseAtfDeltaF') && odo && odo.miles >= 50000) ev.push({ kind: 'schedule', text: `At about ${mi(odo.miles)}, close to Toyota's 60,000-mile inspection, which checks the transmission for leaks.`, ref: { type: 'service', kind: 'atf' } });
  const multi = last(entries, 'multipoint');
  if (keys.some((k) => k === 'keyOnVolts' || k === 'avgChargeVolts') && multi) ev.push({ kind: 'record', text: `Battery and charging last checked in a multipoint inspection on ${fmtDate(multi.date)}.`, ref: { type: 'service', kind: 'multipoint' } });
  return ev;
}

function serviceCase(m, entries, odo, now) {
  const l = m.last, overdue = m.status === 'overdue';
  let summary = m.text;
  if (overdue && l && odo && l.odo != null && m.kind !== 'inspection') {
    const months = Math.round((now - Date.parse(l.date + 'T12:00:00Z')) / (30.44 * DAY));
    summary = `About ${mi(odo.miles - l.odo)} and ${months} months since the last one on record (${fmtDate(l.date)}). ${m.note}`;
  }
  return {
    id: `s-${m.kind}`, source: 'record', kind: m.kind, severity: overdue ? 'action' : 'watch', system: systemOf(m.kind),
    title: overdue ? (m.kind === 'inspection' ? 'The emissions inspection has expired' : `${m.label} is overdue`) : `No ${m.label.toLowerCase()} on record`,
    summary, repair: REPAIR[m.kind] ?? m.label, window: overdue ? [0, 0] : [0, 4],
    confidence: overdue ? 'High' : 'Low', why: overdue ? "By your service record and Toyota's schedule. If it was done and not logged, mark it done." : 'Nothing on record. It may have been done and not logged.',
    evidence: [
      { kind: 'record', text: l ? `Last on record ${fmtDate(l.date)}${l.odo != null ? ` at ${mi(l.odo)}` : ''}.` : 'None on record.', ref: { type: 'service', kind: m.kind } },
      ...(m.note ? [{ kind: 'schedule', text: `Toyota: ${m.note}`, ref: { type: 'service', kind: m.kind } }] : []),
      ...(odo ? [{ kind: 'record', text: `Odometer about ${mi(odo.miles)}${odo.estimated ? ' (estimated)' : ''}.`, ref: { type: 'service', kind: 'odometer' } }] : []),
    ],
    keys: [],
  };
}

export function buildCases({ an, maint, entries = [], odo = null, now = Date.now() }) {
  const out = [], covered = new Set(), sev = { action: 0, watch: 1, info: 2 }, conf = { High: 0, Medium: 1, Low: 2 };
  // 1. What the driving data shows, with what the record says about the same parts.
  for (const h of an.hypotheses) {
    const items = an.items.filter((i) => h.keys.includes(i.key) && i.worse), proj = an.projections.filter((p) => h.keys.includes(p.key));
    h.keys.forEach((k) => covered.add(k));
    const z = Math.max(0, ...items.map((i) => i.z ?? 0)), strong = z >= 10 || items.length > 1;
    out.push({
      id: `h-${h.keys.join('-')}`, source: 'data', severity: h.when === 'Now' ? 'action' : 'watch', system: systemOf(h.keys[0]),
      title: h.title, summary: (items[0]?.detail ?? h.detail).split('. ')[0] + '.', repair: h.work, detail: h.detail,
      window: proj.length ? [Math.min(h.when === 'Now' ? 0 : 2, proj[0].lo), Math.max(h.when === 'Now' ? 2 : 6, proj[0].hi)] : h.when === 'Now' ? [0, 2] : [2, 6],
      confidence: strong ? 'High' : z >= 6 ? 'Medium' : 'Low',
      why: items.length > 1 ? 'Several measurements agree.' : z ? `The change is ${z.toFixed(0)} times the normal trip-to-trip scatter.` : 'Based on a steady trend.',
      evidence: [
        ...items.map((i) => ({ kind: 'data', text: `${i.title}. ${i.detail.split('. ')[0]}.`, ref: { type: 'measure', key: i.key } })),
        ...proj.map((p) => ({ kind: 'projection', text: `${p.title}: about ${p.weeks} weeks (${p.lo} to ${p.hi}).`, ref: { type: 'measure', key: p.key } })),
        ...recordEvidence(h.keys, entries, maint, odo),
      ],
      keys: h.keys,
    });
  }
  // 2. Trends heading for a limit that no diagnosis covers yet.
  for (const p of an.projections) if (!covered.has(p.key)) {
    covered.add(p.key);
    out.push({ id: `p-${p.key}`, source: 'data', severity: p.level === 'watch' ? 'watch' : 'info', system: systemOf(p.key), title: p.title, summary: `At the current pace it gets there in about ${p.weeks} weeks.`, repair: p.work, window: [p.lo, p.hi], confidence: 'Medium',
      why: 'Projected from the trend across recent trips. The range is the uncertainty.', evidence: [{ kind: 'projection', text: p.detail, ref: { type: 'measure', key: p.key } }, ...recordEvidence([p.key], entries, maint, odo)], keys: [p.key] });
  }
  // 3. Service the record and the schedule say is due.
  // "not on record" only means something once there is a record to look in
  for (const m of maint) if (m.status === 'overdue' || (m.status === 'unknown' && entries.length)) out.push(serviceCase(m, entries, odo, now));
  // 4. What only the record can tell: battery age, before the voltage shows anything.
  if (!last(entries, 'battery') && !covered.has('keyOnVolts') && entries.length) {
    const years = Math.floor((now - Date.UTC(2020, 0, 1)) / (365.25 * DAY));
    if (years >= 4) out.push({ id: 'battery-age', source: 'record', severity: 'watch', system: 'electrical', title: 'The battery may be near the end of its life',
      summary: `No replacement is on record. If it is the original from 2020 it is about ${years} years old; most last 3 to 5.`, repair: 'Load-test the battery', window: [0, 8], confidence: 'Low',
      why: an.ready ? 'Based on age alone. The voltage at start shows no decline yet.' : 'Based on age alone. There is not enough driving data yet to see its voltage trend.',
      evidence: [{ kind: 'record', text: 'Battery replaced: none on record.', ref: { type: 'service', kind: 'battery' } }, ...recordEvidence(['keyOnVolts'], entries, maint, odo).filter((e) => e.ref.kind === 'multipoint')], keys: ['keyOnVolts'] });
  }
  return out.sort((a, b) => sev[a.severity] - sev[b.severity] || a.window[0] - b.window[0] || conf[a.confidence] - conf[b.confidence]);
}

// Shop visits: what to do now, what rides along with the next mileage service, and what comes later.
export function repairPlan(cases, maint, odo) {
  const sched = maint.filter((m) => (m.status === 'soon' || m.status === 'ok') && m.eta != null);
  const mile = sched.filter((m) => m.dueMiles != null).map((m) => m.dueMiles).sort((a, b) => a - b)[0];
  const mileEta = Math.min(...sched.filter((m) => m.dueMiles === mile).map((m) => m.eta));
  const visits = { now: [], next: [], later: [] };
  for (const c of cases) {
    const job = { label: c.repair, severity: c.severity, ref: { type: 'case', id: c.id } };
    // a case that can wait until the next mileage service rides along with it, so it is one trip to the shop
    if (c.window[0] <= 4 && !(c.severity !== 'action' && Number.isFinite(mileEta) && c.window[1] >= mileEta)) visits.now.push(job);
    else if (c.window[0] <= 26 || (Number.isFinite(mileEta) && c.window[1] >= mileEta)) visits.next.push(job);
    else visits.later.push(job);
  }
  for (const m of sched) {
    const job = { label: REPAIR[m.kind] ?? m.label, severity: m.status === 'soon' ? 'info' : 'good', ref: { type: 'service', kind: m.kind }, meta: m.dueMiles ? mi(m.dueMiles) : null };
    if (m.eta <= 4) visits.now.push(job); else if (m.dueMiles === mile || m.eta <= 26) visits.next.push(job); else visits.later.push(job);
  }
  const wk = (w) => `T−${Math.max(0, Math.round(w))} WK`;
  return [
    { id: 'now', title: 'Next visit', when: 'T−0', weeks: 0, sub: 'As soon as you can', jobs: visits.now },
    { id: 'next', title: mile ? `${mile.toLocaleString('en-US')}-mile service` : 'Next service', when: Number.isFinite(mileEta) ? wk(mileEta) : 'T−?', weeks: Number.isFinite(mileEta) ? mileEta : null, sub: mile && odo ? `At ${mi(mile)}, about ${mi(mile - odo.miles)} from now` : '', jobs: visits.next },
    { id: 'later', title: 'Long-term service', when: 'T−26+ WK', sub: 'By mileage', jobs: visits.later },
  ].filter((v) => v.jobs.length);
}

export const STATUS = { action: 'Action', watch: 'Watch', soon: 'Service soon', nodata: 'No data', nominal: 'Nominal' };
export function systemStatus(sys, cases, maint, an) {
  const mine = cases.filter((c) => c.system === sys.id);
  const sev = mine.some((c) => c.severity === 'action') ? 'action' : mine.some((c) => c.severity === 'watch') ? 'watch'
    : maint.some((m) => sys.kinds.includes(m.kind) && m.status === 'soon') ? 'soon' : !an.ready && sys.models.length ? 'nodata' : 'nominal';
  return { sev, cases: mine };
}

export const modelLabel = (k) => MODELS.find((m) => m.key === k)?.label ?? k;
