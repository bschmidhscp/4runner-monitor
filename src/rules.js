// All limits live here as data. Edit a number to tune an alert or drift limit.
const trim = (b) => (s) => (s[`stft${b}`] == null || s[`ltft${b}`] == null ? null : Math.abs(s[`stft${b}`] + s[`ltft${b}`]));
const running = (s, c) => s.rpm > 400 && c.engineRunningMs > 60000;
const keyOn = (s, c) => !s.rpm && c.engineRunningMs === null;
const warmCl = (s, c) => c.warm && s.closedLoop === true;
const f0 = (v) => Math.round(v);

const trimRules = (b) => [
  { id: `trim-b${b}-watch`, level: 'watch', metric: trim(b), test: (v) => v > 10, sustainMs: 120000, when: warmCl,
    message: (v) => `Bank ${b} fuel trim off by ${f0(v)}%. Possible air leak or sensor drift; note it for service.` },
  { id: `trim-b${b}-alert`, level: 'alert', metric: trim(b), test: (v) => v > 15, sustainMs: 60000, when: warmCl,
    message: (v) => `Bank ${b} fuel trim way off: ${f0(v)}%. Engine is compensating hard; get it checked soon.` },
];

export const ALERT_RULES = [
  { id: 'coolant-watch', level: 'watch', metric: (s) => s.coolantF, test: (v) => v > 215, sustainMs: 30000, when: (s, c) => c.warm,
    message: (v) => `Coolant warm: ${f0(v)} °F. Watch it; ease off if it climbs.` },
  { id: 'coolant-alert', level: 'alert', metric: (s) => s.coolantF, test: (v) => v > 225, sustainMs: 10000, when: (s, c) => c.warm,
    message: (v) => `Engine hot: ${f0(v)} °F. Ease off; pull over if it keeps climbing.` },
  { id: 'atf-watch', level: 'watch', metric: (s) => s.atfF, test: (v) => v > 220, sustainMs: 60000, when: () => true,
    message: (v) => `Transmission fluid warm: ${f0(v)} °F. Ease off the throttle or tow load.` },
  { id: 'atf-alert', level: 'alert', metric: (s) => s.atfF, test: (v) => v > 230, sustainMs: 30000, when: () => true,
    message: (v) => `Transmission fluid hot: ${f0(v)} °F. Ease off; pull over if it keeps climbing.` },
  { id: 'atf-critical', level: 'critical', metric: (s) => s.atfF, test: (v) => v > 250, sustainMs: 0, when: () => true,
    message: (v) => `Transmission fluid critical: ${f0(v)} °F. Pull over now and let it cool.` },
  { id: 'charge-watch', level: 'watch', metric: (s) => s.volts, test: (v) => v < 13.6, sustainMs: 60000, when: running,
    message: (v) => `Charging voltage low: ${v.toFixed(1)} V. Watch it.` },
  { id: 'charge-alert', level: 'alert', metric: (s) => s.volts, test: (v) => v < 13.5 || v > 14.8, sustainMs: 30000, when: running,
    message: (v) => `Charging problem: ${v.toFixed(1)} V. Alternator or battery may be failing.` },
  { id: 'battery-keyon-watch', level: 'watch', metric: (s) => s.volts, test: (v) => v < 12.4, sustainMs: 0, when: keyOn,
    message: (v) => `Battery low at key-on: ${v.toFixed(1)} V. Consider testing it.` },
  { id: 'battery-keyon-alert', level: 'alert', metric: (s) => s.volts, test: (v) => v < 12.2, sustainMs: 0, when: keyOn,
    message: (v) => `Battery weak at key-on: ${v.toFixed(1)} V. May not start next time.` },
  ...trimRules(1), ...trimRules(2),
  { id: 'idle-watch', level: 'watch', metric: (s) => s.rpm, test: (v) => v > 900, sustainMs: 60000, when: (s, c) => c.warm && s.mph === 0,
    message: (v) => `Warm idle high: ${f0(v)} rpm.` },
  { id: 'idle-alert', level: 'alert', metric: (s) => s.rpm, test: (v) => v > 1000, sustainMs: 60000, when: (s, c) => c.warm && s.mph === 0,
    message: (v) => `Warm idle very high: ${f0(v)} rpm. Possible vacuum leak or throttle issue.` },
  // metric gets (s, ctx); value is the new codes or 'MIL on'
  { id: 'mil', level: 'alert', metric: (s, c) => (c.newDtcs.length ? c.newDtcs.join(', ') : s.mil ? 'MIL on' : null), test: () => true, sustainMs: 0, when: () => true,
    message: (v) => `Check-engine: ${v}. Get codes read soon.` },
];

// Drift = mean of last 10 trips vs mean of all earlier, needs 15+ trips. limit is points/units, or a fraction of baseline when relative.
// dir: 'up' flags only increases, 'down' only drops, omitted flags both.
const trimDrift = (metric, label) => ({ metric, label, unit: '%', limit: 4, hint: 'Fuel trim is creeping; check for vacuum leaks, dirty MAF or O2 sensors.' });
export const DRIFT_RULES = [
  trimDrift('idleTrimB1', 'Bank 1 idle fuel trim'), trimDrift('idleTrimB2', 'Bank 2 idle fuel trim'),
  trimDrift('cruiseTrimB1', 'Bank 1 cruise fuel trim'), trimDrift('cruiseTrimB2', 'Bank 2 cruise fuel trim'),
  { metric: 'cruiseAtfDeltaF', label: 'Highway transmission fluid temp above outside air', unit: '°F', limit: 8, hint: 'Running hotter for the same conditions; check ATF level and condition and the cooler.' },
  { metric: 'keyOnVolts', label: 'Key-on battery voltage', unit: 'V', limit: 0.2, dir: 'down', hint: 'Battery resting voltage sagging; test the battery.' },
  { metric: 'peakCoolantF', label: 'Peak coolant temp', unit: '°F', limit: 8, hint: 'Running hotter; check coolant level, water pump, thermostat.' },
  { metric: 'warmupMin', label: 'Warm-up time', unit: ' min', limit: 0.25, relative: true, dir: 'up', hint: 'Slower to warm up; thermostat may be stuck open.' },
];

// Reference lines drawn on trend charts (same numbers as the alert rules above).
export const LIMITS = {
  peakAtfF: [{ v: 220, level: 'watch' }, { v: 230, level: 'alert' }],
  peakCoolantF: [{ v: 215, level: 'watch' }, { v: 225, level: 'alert' }],
  keyOnVolts: [{ v: 12.4, level: 'watch' }, { v: 12.2, level: 'alert' }],
  avgChargeVolts: [{ v: 13.6, level: 'watch' }, { v: 14.8, level: 'alert' }],
};
