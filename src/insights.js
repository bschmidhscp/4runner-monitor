// Turns raw readings into conclusions: what it means, what happens next, how it compares to this truck's own history.
import { ALERT_RULES, DRIFT_RULES } from './rules.js';

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const vals = (a, k) => a.map((s) => s[k]).filter((v) => v != null);
const f = (v, d = 0) => v.toFixed(d);
const sg = (v) => (v > 0 ? '+' : '') + v.toFixed(1);
const RANK = { good: 0, info: 1, watch: 2, alert: 3 };

// Straight-line fit, units per minute. null when there is too little data.
function slopePerMin(samples, key) {
  const p = samples.filter((s) => s[key] != null);
  if (p.length < 30) return null;
  const xs = p.map((s) => (s.t - p[0].t) / 60000), ys = p.map((s) => s[key]), mx = mean(xs), my = mean(ys);
  let n = 0, d = 0;
  xs.forEach((x, i) => { n += (x - mx) * (ys[i] - my); d += (x - mx) ** 2; });
  return d ? n / d : null;
}

const TYPICAL_KEYS = ['avgAtfF', 'cruiseAtfDeltaF', 'warmupMin', 'keyOnVolts', 'warmIdleRpm', 'mpg', 'peakCoolantF', 'avgChargeVolts'];
// What a normal trip looks like for this truck: averages over past trips. null until there are 3.
export const typicalOf = (trips) => (trips.length < 3 ? null : Object.fromEntries(TYPICAL_KEYS.map((k) => [k, mean(vals(trips, k))])));

// Positive trim = the computer is adding fuel because it sees too little. Where it shows up says where to look.
export function trimMeaning(b1, b2) {
  if (b1 == null || b2 == null) return null;
  const hi = Math.max(Math.abs(b1), Math.abs(b2)), txt = `bank 1 ${sg(b1)}%, bank 2 ${sg(b2)}%`;
  if (hi < 5) return { level: 'good', title: 'Fuel mixture is on target', detail: `The engine is barely correcting (${txt}).` };
  const level = hi >= 15 ? 'alert' : hi >= 10 ? 'watch' : 'info', adding = (b1 + b2) / 2 > 0;
  let why;
  if (Math.abs(b1 - b2) >= 5) why = `Only bank ${Math.abs(b1) > Math.abs(b2) ? 1 : 2} is off, so look at that side: a vacuum or exhaust leak, a tired O2 sensor or a weak injector.`;
  else if (adding) why = 'Both banks are short on fuel. Most likely an intake air leak, a dirty MAF sensor or low fuel pressure.';
  else why = 'Both banks are cutting fuel. Possible leaking injector, high fuel pressure or a MAF sensor reading too high.';
  return { level, title: `Fuel system is ${adding ? 'adding' : 'cutting'} fuel (${txt})`, detail: why };
}

const DTC_HINTS = {
  P0171: 'Bank 1 running lean: check for intake leaks and the MAF sensor.', P0174: 'Bank 2 running lean: check for intake leaks and the MAF sensor.',
  P0300: 'Random misfire: check plugs and coils.', P0420: 'Catalytic converter efficiency, bank 1: often an aging O2 sensor or converter.',
  P0430: 'Catalytic converter efficiency, bank 2: often an aging O2 sensor or converter.', P0128: 'Coolant not reaching temperature: thermostat stuck open.',
  P0440: 'Evap system fault: start by checking the gas cap.', P0455: 'Large evap leak: check the gas cap and hoses.', P0456: 'Small evap leak: check the gas cap and hoses.',
};

export function liveInsights(samples, typical = null) {
  const s = samples.at(-1);
  if (!s) return { level: 'info', text: 'Waiting for data from the truck.', items: [] };
  const last = (ms) => samples.filter((x) => x.t >= s.t - ms);
  const started = samples.find((x) => x.rpm > 400), runMin = started ? (s.t - started.t) / 60000 : 0;
  const warm = s.coolantF >= 170, items = []; let tag = '';
  const add = (level, title, detail) => items.push({ level, title, detail, tag }); // tag tells the UI which icon and trace to draw

  tag = 'atf';
  if (s.atfF != null) {
    const slope = slopePerMin(last(180000), 'atfF'), next = s.atfF < 220 ? 220 : 230, eta = warm && slope > 0.5 ? (next - s.atfF) / slope : Infinity; // warm-up heat-soak is expected, only project once warm
    if (s.atfF >= 230) add('alert', `Transmission fluid is too hot: ${f(s.atfF)} °F`, 'Ease off. Heat over 230 °F ages the fluid fast; pull over and let it cool if it keeps rising.');
    else if (s.atfF >= 220) add('watch', `Transmission fluid is running hot: ${f(s.atfF)} °F`, 'Lighten the load or slow down before it reaches 230 °F.');
    else if (eta <= 20) add(eta <= 8 ? 'watch' : 'info', `Transmission fluid ${f(s.atfF)} °F and climbing`, `Up ${f(slope, 1)} °F per minute. At this pace it hits ${next} °F in about ${Math.max(1, Math.round(eta))} min. Easing off now keeps it under.`);
    else if (warm && typical?.avgAtfF != null && s.atfF - typical.avgAtfF >= 15) add('info', `Transmission fluid ${f(s.atfF)} °F, hotter than usual`, `${f(s.atfF - typical.avgAtfF)} °F above your usual ${f(typical.avgAtfF)} °F. Normal when towing, climbing or on a hot day.`);
    else add('good', `Transmission fluid ${f(s.atfF)} °F${warm ? ', steady' : ', still warming'}`, typical?.avgAtfF != null ? `Your usual trip averages ${f(typical.avgAtfF)} °F.` : 'No history yet to compare against.');
  }

  tag = 'coolant';
  if (s.coolantF != null) {
    if (s.coolantF > 225) add('alert', `Engine is overheating: ${f(s.coolantF)} °F`, 'Ease off and pull over if it keeps climbing.');
    else if (s.coolantF > 215) add('watch', `Engine is running hot: ${f(s.coolantF)} °F`, 'Watch it; slow down or lighten the load.');
    else if (started && s.coolantF < 190) {
      const slope = slopePerMin(last(120000), 'coolantF'), eta = slope > 0.5 ? (190 - s.coolantF) / slope : null, usual = typical?.warmupMin;
      if (usual && runMin > Math.max(10, usual * 1.25) && s.coolantF < 175) add('watch', `Slow to warm up: ${f(s.coolantF)} °F after ${f(runMin)} min`, `Your truck usually gets there in ${f(usual, 1)} min. A thermostat stuck open is the usual cause (code P0128).`);
      else add('info', `Engine warming up: ${f(s.coolantF)} °F`, eta ? `Reaches operating temperature in about ${Math.max(1, Math.round(eta))} min${usual ? ` (usual ${f(usual, 1)} min from start)` : ''}.` : 'Fuel and charging checks start once it is warm.');
    }
  }

  tag = 'fuel';
  const cl = last(120000).filter((x) => x.closedLoop && x.coolantF >= 170);
  if (cl.length >= 30) {
    const t = trimMeaning(mean(cl.map((x) => (x.stft1 ?? NaN) + (x.ltft1 ?? NaN)).filter((v) => !Number.isNaN(v))), mean(cl.map((x) => (x.stft2 ?? NaN) + (x.ltft2 ?? NaN)).filter((v) => !Number.isNaN(v))));
    if (t) add(t.level, t.title, t.detail);
  } else if (started && !warm) add('info', 'Fuel mixture check waits for warm-up', 'Trims mean nothing while the engine is cold and in open loop.');

  tag = 'power';
  if (started && runMin > 1) {
    const v = mean(vals(last(60000), 'volts'));
    if (v != null) {
      if (v > 14.8 || v < 13.5) add('alert', `Charging problem: ${f(v, 1)} V`, v > 14.8 ? 'Regulator may be overcharging; it can cook the battery.' : 'Alternator or belt may be failing. The battery is running down.');
      else if (v < 13.8) add('info', `Charging a little low: ${f(v, 1)} V`, 'Within limits, but note it if it stays here.');
      else add('good', `Charging system healthy: ${f(v, 1)} V`, 'The alternator is keeping the battery topped up.');
    }
  } else if (!started && s.volts != null) {
    const low = typical?.keyOnVolts != null && s.volts < typical.keyOnVolts - 0.2;
    if (s.volts < 12.2) add('alert', `Battery weak at rest: ${f(s.volts, 1)} V`, 'It may not start next time. Get it tested.');
    else if (s.volts < 12.4 || low) add('watch', `Battery at rest ${f(s.volts, 1)} V, lower than normal`, typical?.keyOnVolts != null ? `Usually ${f(typical.keyOnVolts, 1)} V. Consider testing it.` : 'Consider testing it.');
    else add('good', `Battery healthy at rest: ${f(s.volts, 1)} V`, 'Strong start.');
  }

  tag = 'mpg';
  let miles = 0, gal = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1].maf != null) { const dh = (samples[i].t - samples[i - 1].t) / 3600000; miles += (samples[i - 1].mph ?? 0) * dh; gal += (samples[i - 1].maf * dh * 3600) / (14.7 * 2819); }
  if (miles >= 0.3 && gal > 0.005) {
    const recent = last(30000), g30 = mean(vals(recent, 'maf')) * 3600 / (14.7 * 2819), v30 = mean(vals(recent, 'mph'));
    add('info', `Averaging ${f(miles / gal, 1)} mpg this trip`, `${v30 > 3 && g30 ? `Right now about ${f(v30 / g30)} mpg. ` : ''}${typical?.mpg != null ? `Your usual is ${f(typical.mpg, 1)}. ` : ''}Estimated from air flow.`);
  }

  tag = 'idle';
  const idle = last(60000).filter((x) => x.mph === 0 && x.rpm > 400 && x.coolantF >= 170);
  if (idle.length >= 45 && typical?.warmIdleRpm != null) {
    const r = mean(vals(idle, 'rpm'));
    if (r - typical.warmIdleRpm >= 100) add('info', `Idling high: ${f(r)} rpm`, `${f(r - typical.warmIdleRpm)} rpm above usual. A vacuum leak or dirty throttle body are the common causes.`);
  }

  tag = 'codes';
  if (s.dtcs?.length) for (const c of s.dtcs) add('watch', `Trouble code ${c} is stored`, DTC_HINTS[c] ?? 'Get it read with a scanner for details.');
  else if (s.mil) add('watch', 'Check-engine light is on', 'The code has not been read yet.');
  else if (s.dtcs) add('good', 'No trouble codes stored', 'Checked at connect and every 5 minutes.');

  items.sort((a, b) => RANK[b.level] - RANK[a.level]);
  const top = items[0];
  const level = !top || RANK[top.level] < 2 ? 'good' : top.level;
  return { level, text: level === 'good' ? 'Everything looks normal.' : top.title, detail: level === 'good' ? '' : top.detail, items };
}

const NAME = { atf: 'Transmission fluid', coolant: 'Engine temperature', charge: 'Charging', battery: 'Battery at start', trim: 'Fuel trim', idle: 'Idle speed', mil: 'Check-engine light or new code' };
export function tripDebrief(s, typical = null, drift = []) {
  const lines = [], add = (level, text) => lines.push({ level, text });
  const worst = new Map(); // one line per subsystem, highest level only
  for (const id of s.alerts) {
    const lvl = ALERT_RULES.find((r) => r.id === id)?.level === 'watch' ? 'watch' : 'alert', key = id.split('-')[0];
    if (!worst.has(key) || RANK[lvl] > RANK[worst.get(key)]) worst.set(key, lvl);
  }
  for (const [key, lvl] of worst) add(lvl, `${NAME[key] ?? key}: ${lvl} level reached during this trip.`);
  if (s.warmupMin != null && typical?.warmupMin) add(s.warmupMin > typical.warmupMin * 1.25 ? 'watch' : 'good', `Warm-up took ${f(s.warmupMin, 1)} min (usual ${f(typical.warmupMin, 1)}).${s.warmupMin > typical.warmupMin * 1.25 ? ' Slower than normal: possible thermostat stuck open.' : ''}`);
  if (s.peakAtfF != null) add('good', `Transmission fluid peaked at ${f(s.peakAtfF)} °F${typical?.avgAtfF != null ? ` and averaged ${f(s.avgAtfF)} °F (usual ${f(typical.avgAtfF)})` : ''}.`);
  const t = trimMeaning(s.cruiseTrimB1, s.cruiseTrimB2) ?? trimMeaning(s.idleTrimB1, s.idleTrimB2);
  if (t && !(t.level === 'good' && worst.has('trim'))) add(t.level, `${t.title}. ${t.detail}`); // a trip average can hide a short fault
  if (s.keyOnVolts != null && s.avgChargeVolts != null) add(s.keyOnVolts < 12.4 || s.avgChargeVolts < 13.6 ? 'watch' : 'good', `Battery ${f(s.keyOnVolts, 1)} V at start, charging at ${f(s.avgChargeVolts, 1)} V.`);
  if (s.mpg != null) add('info', `Fuel economy about ${f(s.mpg, 1)} mpg${typical?.mpg != null ? ` (usual ${f(typical.mpg, 1)})` : ''}.`);
  for (const d of drift) add('watch', d.message);
  lines.sort((a, b) => RANK[b.level] - RANK[a.level]);
  const ok = !lines.some((l) => RANK[l.level] >= 2);
  return { ok, headline: ok ? 'All normal' : 'Needs a look', lines };
}

// Slow changes across many trips, stated per month so they are easy to judge.
export function trendInsights(trips) {
  const out = [];
  for (const r of DRIFT_RULES) {
    const p = trips.filter((t) => t[r.metric] != null).map((t) => [Date.parse(t.id) / 864e5, t[r.metric]]);
    if (p.length < 8 || p.at(-1)[0] - p[0][0] < 14) continue;
    const mx = mean(p.map((q) => q[0])), my = mean(p.map((q) => q[1]));
    const slope = p.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0) / p.reduce((a, q) => a + (q[0] - mx) ** 2, 0), month = slope * 30;
    const limit = r.relative ? r.limit * Math.abs(my) : r.limit;
    if (Math.abs(month) < limit / 2 || (r.dir === 'up' && month < 0) || (r.dir === 'down' && month > 0)) continue;
    out.push({ level: 'info', text: `${r.label} is trending ${month > 0 ? 'up' : 'down'} about ${Math.abs(month).toFixed(1)}${r.unit} per month across ${p.length} trips. ${r.hint}` });
  }
  return out;
}
