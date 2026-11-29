const mean = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : null);
const nums = (samples, key, keep = () => true) => samples.filter((s) => s[key] != null && keep(s)).map((s) => s[key]);
const trimSum = (b) => (s) => s[`stft${b}`] + s[`ltft${b}`];
const max = (a) => (a.length ? Math.max(...a) : null);

export function summarizeTrip(samples, alertsSeen) {
  const t0 = samples[0].t, warm = (s) => s.coolantF >= 170;
  const idle = (s) => warm(s) && s.mph === 0 && s.rpm > 400;
  const cruise = (s) => warm(s) && s.closedLoop && s.mph >= 45 && s.mph <= 75;
  const trim = (b, keep) => mean(samples.filter((s) => s[`stft${b}`] != null && s[`ltft${b}`] != null && keep(s)).map(trimSum(b)));
  const started = samples.findIndex((s) => s.rpm > 400);
  const hot = samples.find((s) => s.coolantF >= 190);
  let miles = 0;
  for (let i = 1; i < samples.length; i++) miles += ((samples[i - 1].mph ?? 0) * (samples[i].t - samples[i - 1].t)) / 3600000;
  return {
    id: new Date(t0).toISOString(), start: t0, end: samples.at(-1).t, miles: Math.round(miles * 100) / 100,
    keyOnVolts: mean(nums(started < 0 ? samples : samples.slice(0, started), 'volts')),
    avgChargeVolts: mean(nums(samples, 'volts', (s) => s.rpm > 400)),
    warmupMin: hot ? Math.round(((hot.t - t0) / 60000) * 10) / 10 : null,
    peakCoolantF: max(nums(samples, 'coolantF')), peakAtfF: max(nums(samples, 'atfF')), avgAtfF: mean(nums(samples, 'atfF')),
    idleTrimB1: trim(1, idle), idleTrimB2: trim(2, idle), cruiseTrimB1: trim(1, cruise), cruiseTrimB2: trim(2, cruise),
    warmIdleRpm: mean(nums(samples, 'rpm', idle)),
    alerts: [...new Set(alertsSeen.map((a) => a.id))],
  };
}

export function healthReport(summary, drift) {
  const lines = [...summary.alerts.map((id) => `Alert during trip: ${id}`), ...drift.map((d) => d.message)];
  return { ok: !lines.length, lines: lines.length ? lines : ['All normal.'] };
}
