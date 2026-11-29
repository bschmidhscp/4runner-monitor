// Service record + Toyota's schedule for this truck → what is due, when, and what the history means for the findings.
// Intervals: Toyota Warranty & Maintenance Guide, 2020 4Runner, normal driving (maintenance log pp. 38-54, item explanations pp. 54-57).
const DAY = 864e5;

export const KINDS = {
  oil: 'Engine oil and filter', rotate: 'Tire rotation', tires: 'Tires replaced', align: 'Wheel alignment', wipers: 'Wiper blades',
  cabin: 'Cabin air filter', engineAir: 'Engine air filter', propshaft: 'Propeller shaft lube and re-torque', brakeCheck: 'Brake thickness and runout check',
  brakes: 'Brake pads or rotors replaced', belts: 'Drive belt inspection', coolant: 'Engine coolant', plugs: 'Spark plugs', atf: 'Transmission fluid',
  diff: 'Differential and transfer case oil', battery: 'Battery replaced', inspection: 'State emissions inspection', multipoint: 'Multipoint inspection',
};

// miles, months: repeat interval. first: first milestone when it differs from the interval. frequent: short-interval items where "not on record" matters.
export const SCHEDULE = [
  // Owner drives repeated short trips below freezing: Toyota's special operating condition (guide p.56) sets 5,000 mi / 6 months regardless of oil.
  { kind: 'oil', miles: 5000, months: 6, frequent: true, note: 'Every 5,000 miles or 6 months, because of short trips in freezing weather.' },
  { kind: 'rotate', miles: 5000, months: 6, frequent: true, note: 'Every 5,000 miles or 6 months.' },
  { kind: 'propshaft', miles: 15000, months: 18, note: 'Every 15,000 miles or 18 months.' },
  { kind: 'cabin', miles: 30000, months: 36, note: 'Every 30,000 miles or 36 months.' },
  { kind: 'engineAir', miles: 30000, months: 36, note: 'Every 30,000 miles or 36 months.' },
  { kind: 'brakeCheck', miles: 30000, months: 36, note: 'Pad and rotor thickness and runout, every 30,000 miles.' },
  { kind: 'belts', miles: 15000, months: 18, first: 60000, note: 'First at 60,000 miles, then every 15,000.' },
  { kind: 'coolant', miles: 100000, months: 120, note: 'First replacement at 100,000 miles or 120 months.' },
  { kind: 'plugs', miles: 120000, months: 144, note: 'At 120,000 miles or 144 months.' },
  { kind: 'atf', miles: 60000, months: 72, conditional: true, note: 'Toyota only calls for replacement at 60,000 miles if you tow or carry heavy loads.' },
];

export const last = (entries, kind) => entries.filter((e) => e.items?.includes(kind)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
const addMonths = (iso, m) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + m); return d; };

// Best odometer guess: the latest dated reading (service, manual or from the truck), plus trip miles driven since.
export function odometer(entries, trips, reading) {
  const pts = entries.filter((e) => e.odo != null).map((e) => ({ odo: e.odo, t: Date.parse(e.date + 'T12:00:00Z'), approx: !!e.approx }));
  if (reading) pts.push({ odo: reading.miles, t: reading.t, approx: false });
  if (!pts.length) return null;
  const base = pts.sort((a, b) => b.t - a.t || a.approx - b.approx)[0]; // an exact reading beats an approximate one from the same day
  const since = trips.filter((t) => Date.parse(t.id) > base.t).reduce((s, t) => s + (t.miles || 0), 0);
  return { miles: Math.round(base.odo + since), asOf: base.t, estimated: since > 0 || base.approx };
}

// How far the truck goes in a typical week: from trips when there are enough, otherwise between odometer readings.
export function milesPerWeek(entries, trips) {
  if (trips.length >= 10) {
    const t = trips.map((x) => Date.parse(x.id)), weeks = (Math.max(...t) - Math.min(...t)) / (7 * DAY);
    if (weeks >= 3) return trips.reduce((s, x) => s + (x.miles || 0), 0) / weeks;
  }
  const pts = entries.filter((e) => e.odo != null).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (pts.length >= 2) { const a = pts[0], b = pts.at(-1), w = (Date.parse(b.date) - Date.parse(a.date)) / (7 * DAY); if (w >= 4) return (b.odo - a.odo) / w; }
  return null;
}

// Each scheduled item: when it was last done, when it is next due, and how urgent that is.
export function schedule(entries, odo, now = Date.now(), mpw = null) {
  const out = [];
  for (const s of SCHEDULE) {
    const l = last(entries, s.kind);
    let dueMiles = null, dueDate = null, basis;
    if (l) { dueMiles = l.odo != null ? l.odo + s.miles : null; dueDate = addMonths(l.date, s.months).getTime(); basis = 'record'; }
    else if (s.frequent) basis = 'none';
    else if (odo) { const first = s.first ?? s.miles; dueMiles = odo.miles - 5000 < first ? first : Math.ceil((odo.miles - 5000) / s.miles) * s.miles; basis = 'schedule'; }
    const milesLeft = dueMiles != null && odo ? dueMiles - odo.miles : null, daysLeft = dueDate != null ? (dueDate - now) / DAY : null;
    const weeks = [milesLeft != null && mpw ? milesLeft / mpw : null, daysLeft != null ? daysLeft / 7 : null].filter((w) => w != null);
    const eta = weeks.length ? Math.min(...weeks) : null;
    let status = basis === 'none' ? 'unknown' : (milesLeft != null && milesLeft <= 0) || (daysLeft != null && daysLeft <= 0) ? 'overdue' : (milesLeft != null && milesLeft <= 1000) || (daysLeft != null && daysLeft <= 45) ? 'soon' : 'ok';
    if (s.conditional) status = 'conditional';
    out.push({ kind: s.kind, label: KINDS[s.kind], note: s.note, last: l ?? null, dueMiles, dueDate, milesLeft, daysLeft, eta, status, basis, text: describe(s, l, dueMiles, dueDate, milesLeft, daysLeft, status, basis) });
  }
  // State emissions inspection: due when the last one expires.
  const insp = last(entries, 'inspection');
  if (insp?.goodUntil) {
    const dueDate = Date.parse(insp.goodUntil + 'T12:00:00Z'), daysLeft = (dueDate - now) / DAY;
    out.push({ kind: 'inspection', label: KINDS.inspection, last: insp, dueDate, daysLeft, eta: daysLeft / 7, status: daysLeft <= 0 ? 'overdue' : daysLeft <= 45 ? 'soon' : 'ok', basis: 'record',
      text: daysLeft <= 0 ? `The last one was good until ${fmtDate(dueDate)}. Renew it unless that is already done.` : `Good until ${fmtDate(dueDate)}.` });
  }
  const rank = { overdue: 0, unknown: 1, soon: 2, ok: 3, conditional: 4 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || (a.eta ?? 1e9) - (b.eta ?? 1e9));
}

const fmtDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const fmtMi = (m) => `${Math.round(m).toLocaleString('en-US')} mi`;
function describe(s, l, dueMiles, dueDate, milesLeft, daysLeft, status, basis) {
  if (status === 'conditional') return s.note;
  if (basis === 'none') return `None on record. ${s.note} If it has been done, mark it done so the schedule can track it.`;
  const was = l ? `Last on record ${fmtDate(Date.parse(l.date + 'T12:00:00Z'))}${l.odo != null ? ` at ${fmtMi(l.odo)}` : ''}. ` : 'None on record, so this follows the factory schedule. ';
  const due = [dueMiles != null ? fmtMi(dueMiles) : null, dueDate != null ? fmtDate(dueDate) : null].filter(Boolean).join(' or ');
  if (status === 'overdue') return `${was}Was due at ${due}, whichever came first.`;
  const left = [milesLeft != null ? `${fmtMi(milesLeft)} to go` : null, daysLeft != null ? `${Math.round(daysLeft / 7)} weeks` : null].filter(Boolean).join(', ');
  return `${was}Due at ${due}${left ? ` (${left})` : ''}.`;
}

// What the history adds to the findings: a change that lines up with a service, and what is (not) on record for a suspect system.
export function addServiceContext(an, entries, now = Date.now()) {
  for (const it of an.items) {
    const t = Date.parse(it.since), near = entries.filter((e) => e.items?.length && !e.items.includes('odometer') && Math.abs(Date.parse(e.date + 'T12:00:00Z') - t) <= 10 * DAY);
    if (near.length) { it.service = near[0]; it.detail += ` This lines up with ${near[0].title.toLowerCase()} on ${fmtDate(Date.parse(near[0].date + 'T12:00:00Z'))}.`; }
  }
  const years = (iso) => (now - Date.parse(iso + 'T12:00:00Z')) / (365.25 * DAY);
  for (const h of an.hypotheses) {
    if (h.keys.includes('cruiseAtfDeltaF')) { const a = last(entries, 'atf'); h.detail += a ? ` Transmission fluid was last serviced ${fmtDate(Date.parse(a.date + 'T12:00:00Z'))}.` : ' No transmission fluid service is on record.'; }
    if (h.keys.includes('keyOnVolts')) { const b = last(entries, 'battery'); h.detail += b ? ` The battery was replaced ${fmtDate(Date.parse(b.date + 'T12:00:00Z'))}, about ${years(b.date).toFixed(1)} years ago.` : ` No battery replacement is on record. If it is the original from 2020 it is about ${Math.floor(years('2020-01-01'))} years old, past the usual 3 to 5 years.`; }
    if (h.keys.some((k) => k === 'peakCoolantF' || k === 'warmupMin')) { const c = last(entries, 'coolant'); h.detail += c ? ` Coolant was last replaced ${fmtDate(Date.parse(c.date + 'T12:00:00Z'))}.` : ' The coolant is probably original; Toyota first replaces it at 100,000 miles.'; }
    if (h.keys.includes('mpg')) { const r = last(entries, 'rotate'), a = last(entries, 'align'); h.detail += ` Last rotation on record: ${r ? fmtDate(Date.parse(r.date + 'T12:00:00Z')) : 'none'}. Last alignment: ${a ? fmtDate(Date.parse(a.date + 'T12:00:00Z')) : 'none'}.`; }
  }
  return an;
}

// Merge two copies of the log (this device and the private repo) without losing either side's entries.
export function mergeLogs(a, b) {
  const byId = new Map();
  for (const e of [...(a?.entries ?? []), ...(b?.entries ?? [])]) { const o = byId.get(e.id); if (!o || (e.updated ?? '') > (o.updated ?? '')) byId.set(e.id, e); }
  const ra = a?.reading, rb = b?.reading;
  return { vehicle: a?.vehicle ?? b?.vehicle, entries: [...byId.values()].sort((x, y) => (x.date < y.date ? 1 : -1)), reading: !ra ? rb : !rb ? ra : ra.t > rb.t ? ra : rb };
}

export const statusLevel = { overdue: 'watch', unknown: 'watch', soon: 'info', ok: 'good', conditional: '' };
