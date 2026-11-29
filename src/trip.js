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
  let miles = 0, mafMiles = 0, gallons = 0;
  for (let i = 1; i < samples.length; i++) {
    const dh = (samples[i].t - samples[i - 1].t) / 3600000, mi = (samples[i - 1].mph ?? 0) * dh;
    miles += mi;
    if (samples[i - 1].maf != null) { mafMiles += mi; gallons += (samples[i - 1].maf * dh * 3600) / (14.7 * 2819); } // air g/s / 14.7 = fuel g/s; 2819 g per gallon
  }
  const delta = samples.filter((s) => cruise(s) && s.atfF != null && s.iatF != null).map((s) => s.atfF - s.iatF);
  return {
    id: new Date(t0).toISOString(), start: t0, end: samples.at(-1).t, miles: Math.round(miles * 100) / 100,
    keyOnVolts: mean(nums(started < 0 ? samples : samples.slice(0, started), 'volts')),
    avgChargeVolts: mean(nums(samples, 'volts', (s) => s.rpm > 400)),
    warmupMin: hot ? Math.round(((hot.t - t0) / 60000) * 10) / 10 : null,
    peakCoolantF: max(nums(samples, 'coolantF')), peakAtfF: max(nums(samples, 'atfF')), avgAtfF: mean(nums(samples, 'atfF')),
    idleTrimB1: trim(1, idle), idleTrimB2: trim(2, idle), cruiseTrimB1: trim(1, cruise), cruiseTrimB2: trim(2, cruise),
    warmIdleRpm: mean(nums(samples, 'rpm', idle)), avgIatF: mean(nums(samples, 'iatF')),
    // driving conditions, so trend analysis can tell weather and load from real change
    startIatF: samples.find((s) => s.iatF != null)?.iatF ?? null, cruiseLoad: mean(nums(samples, 'load', cruise)), cruiseMph: mean(nums(samples, 'mph', cruise)),
    avgMph: samples.length > 1 ? Math.round((miles / ((samples.at(-1).t - t0) / 3600000)) * 10) / 10 : null, stopFrac: Math.round((samples.filter((s) => s.mph === 0).length / samples.length) * 100) / 100,
    // highway-speed ATF minus outside air: comparable across seasons and trip types
    cruiseAtfDeltaF: mean(delta), mpg: gallons > 0.01 && mafMiles > 0.5 ? Math.round((mafMiles / gallons) * 10) / 10 : null,
    alerts: [...new Set(alertsSeen.map((a) => a.id))],
  };
}

