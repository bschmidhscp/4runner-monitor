// 1 Hz fake drive: cold start, 8 min warm-up, 10 min cycle of idle / city / highway. Faults kick in after minute 10.
export function simulateDrive({ durationS = 900, faults = [] } = {}) {
  const out = [];
  for (let i = 0; i < durationS; i++) {
    const p = i % 600, fault = i >= 600;
    const coolantF = Math.min(195, 60 + (135 * i) / 480);
    const atfF = 160 + ((coolantF - 60) / 135) * 35;
    const on = i >= 3; // first 3 samples are key-on, engine off
    const mph = p < 120 || p >= 540 ? 0 : p < 300 ? Math.max(0, 25 + 15 * Math.sin(p / 15)) : 62;
    const s = {
      t: i * 1000, coolantF, atfF, rpm: !on ? 0 : mph === 0 ? (coolantF < 170 ? 1100 : 750) : 1200 + mph * 25,
      mph, load: on ? 20 + mph / 3 : 0, throttle: 14 + mph / 5, iatF: 75, maf: on ? 3 + mph * 0.45 : 0,
      stft1: 2 * Math.sin(i / 7), ltft1: 1.5, stft2: 2 * Math.cos(i / 9), ltft2: 1,
      volts: on ? 14.1 : 12.6, closedLoop: on && i >= 90, mil: false, dtcs: [],
    };
    if (fault && faults.includes('atf-hot')) s.atfF = 240;
    if (fault && faults.includes('charging-low')) s.volts = 13.0;
    if (fault && faults.includes('lean-b1')) s.stft1 = 14;
    if (fault && faults.includes('dtc')) { s.mil = true; s.dtcs = ['P0171']; }
    out.push(s);
  }
  return out;
}
