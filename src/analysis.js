// Trend analysis that separates real change from weather and driving style.
// Each measurement is modelled from the conditions of the trip; only what the conditions do not explain is a finding.
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a, m = mean(a), dof = 1) => Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - dof));
const byId = (a, b) => (a.id < b.id ? -1 : 1);

// What is bad, what moves it, and the smallest change worth mentioning (floor).
export const MODELS = [
  { key: 'cruiseAtfDeltaF', label: 'Transmission fluid temperature at highway speed', unit: '°F', d: 0, covs: ['cruiseLoad', 'cruiseMph'], cov: 'engine load and speed', floor: 5, bad: 'up' },
  { key: 'peakCoolantF', label: 'Peak coolant temperature', unit: '°F', d: 0, covs: ['avgIatF', 'cruiseLoad'], cov: 'outside air and load', floor: 4, bad: 'up' },
  { key: 'warmupMin', label: 'Warm-up time', unit: 'min', d: 1, covs: ['startIatF'], cov: 'starting air temperature', floor: 0.8, bad: 'up' },
  { key: 'keyOnVolts', label: 'Battery voltage at start', unit: 'V', d: 2, covs: ['startIatF'], cov: 'starting air temperature', floor: 0.12, bad: 'down', limit: 12.4, work: 'Battery test, then likely replacement' },
  { key: 'avgChargeVolts', label: 'Charging voltage', unit: 'V', d: 2, covs: ['avgIatF'], cov: 'outside air', floor: 0.2, bad: 'down', limit: 13.6, work: 'Charging system check' },
  { key: 'mpg', label: 'Fuel economy', unit: 'mpg', d: 1, covs: ['avgMph', 'stopFrac'], cov: 'speed and stop-and-go driving', floor: 1, bad: 'down' },
  { key: 'idleTrimB1', label: 'Bank 1 fuel trim at idle', unit: '%', d: 1, covs: [], floor: 2.5, bad: 'away' },
  { key: 'idleTrimB2', label: 'Bank 2 fuel trim at idle', unit: '%', d: 1, covs: [], floor: 2.5, bad: 'away' },
  { key: 'cruiseTrimB1', label: 'Bank 1 fuel trim at highway speed', unit: '%', d: 1, covs: [], floor: 2.5, bad: 'away' },
  { key: 'cruiseTrimB2', label: 'Bank 2 fuel trim at highway speed', unit: '%', d: 1, covs: [], floor: 2.5, bad: 'away' },
  { key: 'warmIdleRpm', label: 'Warm idle speed', unit: 'rpm', d: 0, covs: [], floor: 60, bad: 'up' },
];

function solve(A, b) { // Gaussian elimination with pivoting; null when the system is degenerate
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

// Least squares on standardized covariates (rows may be empty: then it is just the mean).
export function fit(rows, ys) {
  const k = rows[0]?.length ?? 0, mu = [], sc = [];
  for (let j = 0; j < k; j++) { const col = rows.map((r) => r[j]); mu.push(mean(col)); sc.push(sd(col, mu[j]) || 1); }
  const Z = rows.map((r) => [1, ...r.map((v, j) => (v - mu[j]) / sc[j])]), m = k + 1;
  const A = Array.from({ length: m }, (_, a) => Array.from({ length: m }, (_, b) => Z.reduce((s, z) => s + z[a] * z[b], 0) + (a === b && a > 0 ? 1e-6 : 0)));
  const beta = solve(A, Array.from({ length: m }, (_, a) => Z.reduce((s, z, i) => s + z[a] * ys[i], 0)));
  return (r) => (beta ? beta[0] + r.reduce((s, v, j) => s + (beta[j + 1] * (v - mu[j])) / sc[j], 0) : mean(ys));
}

// Expected value of one measurement given the trip's conditions, and what is left over.
// n0: fit on only the first n0 trips (the baseline), so a later change shows up against what used to be normal.
export function adjust(trips, model, n0) {
  const all = trips.filter((t) => t[model.key] != null).sort(byId);
  const covs = model.covs.filter((c) => all.filter((t) => t[c] != null).length >= all.length * 0.8 && new Set(all.map((t) => t[c])).size > 3);
  const rows = all.filter((t) => covs.every((c) => t[c] != null));
  const used = rows.length >= 10 + 4 * covs.length ? covs : [];
  const use = used.length ? rows : all, X = use.map((t) => used.map((c) => t[c])), y = use.map((t) => t[model.key]);
  const k = n0 ?? y.length, p = fit(X.slice(0, k), y.slice(0, k)), fits = X.map(p), resid = y.map((v, i) => v - fits[i]), base = resid.slice(0, k);
  const ssTot = y.slice(0, k).reduce((s, v) => s + (v - mean(y.slice(0, k))) ** 2, 0) || 1;
  return { rows: use.map((t, i) => ({ id: t.id, t: Date.parse(t.id), y: y[i], fit: fits[i], resid: resid[i] })), sigma: sd(base, 0, used.length + 1) || 1e-9,
    used, r2: 1 - base.reduce((s, v) => s + v * v, 0) / ssTot, mean: mean(y.slice(0, k)) };
}

// Best single step in a series (largest two-sample t), with at least 4 points on each side.
export function changePoint(r) {
  let best = null;
  for (let s = 4; s <= r.length - 4; s++) {
    const a = r.slice(0, s), b = r.slice(s), sp = Math.sqrt(((a.length - 1) * sd(a) ** 2 + (b.length - 1) * sd(b) ** 2) / (r.length - 2)) || 1e-9;
    const t = (mean(b) - mean(a)) / (sp * Math.sqrt(1 / a.length + 1 / b.length));
    if (!best || Math.abs(t) > Math.abs(best.t)) best = { index: s, t, shift: mean(b) - mean(a) };
  }
  return best;
}

function slope(xs, ys) { // slope, its standard error and the last point of the fitted line
  const mx = mean(xs), my = mean(ys), sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1e-9;
  const b = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx, res = ys.map((y, i) => y - (my + b * (xs[i] - mx)));
  return { b, se: sd(res, 0, 2) / Math.sqrt(sxx), last: my + b * (xs.at(-1) - mx) };
}

const day = (id) => new Date(id).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const fmt = (v, d) => Math.abs(v).toFixed(d);

export function analyze(trips) {
  const out = { n: trips.length, ready: trips.length >= 10, items: [], projections: [], hypotheses: [], models: {} };
  if (!out.ready) return out;
  for (const m of MODELS) {
    let a = adjust(trips, m);
    if (a.rows.length < 10) continue;
    let r = a.rows.map((x) => x.resid), adjY = r.map((v) => v + a.mean);
    const cp = changePoint(r), idx = r.map((_, i) => i), sl = slope(idx, r);
    let kind = null, since, shift, before, after;
    if (Math.abs(cp.t) >= 4 && Math.abs(cp.shift) >= m.floor) {
      // refit on the trips before the change so "expected" means what used to be normal
      a = adjust(trips, m, cp.index); r = a.rows.map((x) => x.resid); adjY = r.map((v) => v + a.mean);
      kind = 'step'; since = a.rows[cp.index].id; before = mean(adjY.slice(0, cp.index)); after = mean(adjY.slice(cp.index)); shift = after - before;
    } else if (Math.abs(sl.b / sl.se) >= 4 && Math.abs(sl.b * (r.length - 1)) >= m.floor) {
      kind = 'creep'; since = a.rows[0].id; shift = sl.b * (r.length - 1); before = adjY[0]; after = adjY.at(-1);
    }
    if (kind) {
      const worse = m.bad === 'up' ? shift > 0 : m.bad === 'down' ? shift < 0 : Math.abs(after) > Math.abs(before);
      const dir = shift > 0 ? 'up' : 'down', allowed = a.used.length ? `, after allowing for ${m.cov}` : '';
      out.items.push({ key: m.key, label: m.label, unit: m.unit, kind, worse, level: worse ? 'watch' : 'info', since, shift, cp: kind === 'step' ? cp.index : null, a,
        z: Math.abs(shift) / a.sigma, title: kind === 'step' ? `${m.label} stepped ${dir} on ${day(since)}` : `${m.label} is creeping ${dir}`,
        detail: kind === 'step' ? `From about ${fmt(before, m.d)} to ${fmt(after, m.d)} ${m.unit}${allowed}. That is ${(Math.abs(shift) / a.sigma).toFixed(1)} times the normal trip-to-trip scatter.`
          : `About ${fmt(shift, m.d)} ${m.unit} ${dir} across ${r.length} trips${allowed}.` });
    }
    out.models[m.key] = a;
    // Heading for a limit? Project the condition-adjusted trend.
    if (m.limit != null) {
      const recent = a.rows.slice(-30), s2 = slope(recent.map((x) => x.t / 864e5), recent.map((x) => x.resid + a.mean)), toward = (m.bad === 'down' ? -1 : 1) * s2.b;
      if (toward > 0 && toward / s2.se >= 2.5 && (m.limit - s2.last) * (m.bad === 'down' ? -1 : 1) > 0) {
        const days = Math.abs((m.limit - s2.last) / s2.b), lo = Math.abs((m.limit - s2.last) / (s2.b * 1.5)), hi = Math.abs((m.limit - s2.last) / (s2.b * 0.5));
        if (days < 365) out.projections.push({ key: m.key, level: days < 60 ? 'watch' : 'info', weeks: Math.round(days / 7), lo: Math.max(1, Math.round(lo / 7)), hi: Math.round(hi / 7), work: m.work,
          title: `${m.label} is heading for ${m.limit} ${m.unit}`, detail: `At the current pace it gets there in about ${Math.max(1, Math.round(days / 7))} weeks (somewhere between ${Math.max(1, Math.round(lo / 7))} and ${Math.round(hi / 7)}).` });
      }
    }
  }
  out.hypotheses = diagnose(out.items.filter((i) => i.worse).map((i) => i.key));
  for (const h of out.hypotheses) { h.z = Math.max(...out.items.filter((i) => h.keys.includes(i.key)).map((i) => i.z)); h.when = h.z >= 10 ? 'Now' : 'Soon'; }
  return out;
}

// Several signals together say more than one alone.
export function diagnose(bad) {
  const has = (k) => bad.includes(k), trims = bad.filter((k) => /Trim/.test(k)), banks = new Set(trims.map((k) => k.slice(-2))), h = [];
  const add = (level, title, detail, evidence, work, keys) => h.push({ level, title, detail, evidence, work, keys });
  if (has('cruiseAtfDeltaF')) add('watch', 'The transmission is working hotter for the same driving', 'Check the fluid level and condition first (dark or burnt-smelling fluid is the tell), then the transmission cooler and its lines. Heat is the main thing that wears out automatic transmission fluid, and tired fluid is a common cause of torque-converter shudder.', ['Transmission fluid temperature'], 'Inspect transmission fluid and cooler', ['cruiseAtfDeltaF']);
  if (has('peakCoolantF') && !has('warmupMin')) add('watch', 'Cooling capacity may be slipping', 'Coolant peaks higher for the same conditions while warm-up time is unchanged, which points away from the thermostat. Check coolant level and condition, the radiator and fan clutch, and the water pump, a known weak spot on this V6 around 80,000 to 100,000 miles (look for dried coolant crust at the pump).', ['Peak coolant temperature'], 'Check cooling system and water pump', ['peakCoolantF']);
  if (has('warmupMin') && !has('peakCoolantF')) add('watch', 'The thermostat may be stuck partly open', 'The engine takes longer to warm up than the weather explains while peak temperature is normal. That pattern usually means a thermostat that opens too early (code P0128 often follows).', ['Warm-up time'], 'Test the thermostat', ['warmupMin']);
  if (has('warmupMin') && has('peakCoolantF')) add('watch', 'The cooling system is behaving differently on both ends', 'Slower warm-up and a higher peak together are unusual. Have the whole cooling system checked, starting with coolant level, thermostat and water pump.', ['Warm-up time', 'Peak coolant temperature'], 'Pressure-test the cooling system', ['warmupMin', 'peakCoolantF']);
  if (has('keyOnVolts') && !has('avgChargeVolts')) add('watch', 'The battery is aging', 'It rests at a lower voltage than the temperature explains while charging is normal. Get it load-tested before it strands you.', ['Battery voltage at start'], 'Load-test the battery', ['keyOnVolts']);
  if (has('avgChargeVolts')) add('watch', 'Charging output is dropping', 'Check the serpentine belt, the alternator output and the battery cable connections.', ['Charging voltage'], 'Test alternator, belt and cables', ['avgChargeVolts']);
  if (trims.length) add('watch', banks.size > 1 ? 'The fuel system is correcting more than it used to on both banks' : `The fuel system is correcting more than it used to on bank ${banks.has('B1') ? 1 : 2}`,
    banks.size > 1 ? 'Both banks moving together points at something shared: an intake air leak, a dirty MAF sensor or fuel pressure.' : 'One bank on its own points at that side: a vacuum or exhaust leak, an aging O2 sensor or a weak injector.', trims.map((k) => MODELS.find((m) => m.key === k).label), 'Smoke-test for intake leaks, check the MAF sensor', trims);
  if (has('mpg') && !trims.length && !has('warmIdleRpm')) add('watch', 'Fuel economy fell but the engine side looks unchanged', 'Trims and idle are steady, so check tire pressure and alignment, a dragging brake and the air filter before suspecting the engine.', ['Fuel economy'], 'Check tires, alignment and brakes', ['mpg']);
  if (has('warmIdleRpm')) add('watch', 'Idle speed has crept up', 'A dirty throttle body or a small vacuum leak are the usual causes.', ['Warm idle speed'], 'Clean the throttle body, check for vacuum leaks', ['warmIdleRpm']);
  return h;
}

// One axis per system. Outward = worse than this truck's normal (in units of its own trip-to-trip scatter), so a healthy truck is a calm circle.
export const AXES = [
  { label: 'Transmission', keys: ['cruiseAtfDeltaF'] }, { label: 'Coolant peak', keys: ['peakCoolantF'] }, { label: 'Warm-up', keys: ['warmupMin'] }, { label: 'Battery', keys: ['keyOnVolts'] },
  { label: 'Charging', keys: ['avgChargeVolts'] }, { label: 'Fuel trim', keys: ['idleTrimB1', 'idleTrimB2', 'cruiseTrimB1', 'cruiseTrimB2'] }, { label: 'Economy', keys: ['mpg'] }, { label: 'Idle', keys: ['warmIdleRpm'] },
];
export function signature(an, trips) {
  if (!an.ready) return null;
  const ids = [...new Set(trips.map((t) => t.id))].sort(), maps = {};
  for (const [k, a] of Object.entries(an.models)) maps[k] = new Map(a.rows.map((r) => [r.id, r.resid]));
  const bad = (k) => { const m = MODELS.find((x) => x.key === k); return m.bad === 'down' ? -1 : m.bad === 'away' ? Math.sign(an.models[k].mean) || 1 : 1; };
  const values = ids.map((_, i) => AXES.map((ax) => {
    const zs = ax.keys.filter((k) => an.models[k]).map((k) => {
      const w = ids.slice(Math.max(0, i - 2), i + 1).map((id) => maps[k].get(id)).filter((v) => v != null);
      return w.length ? (bad(k) * mean(w)) / an.models[k].sigma : null;
    }).filter((z) => z != null);
    return zs.length ? Math.max(...zs) : null; // the worst measure on the axis speaks for it
  }));
  return { ids, values };
}
