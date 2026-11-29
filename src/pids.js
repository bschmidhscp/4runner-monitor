const r1 = (x) => Math.round(x * 10) / 10;
const c2f = (c) => r1((c * 9) / 5 + 32);
const need = (n, f) => (b) => (b && b.length >= n ? f(b) : null);
const w = (b) => 256 * b[0] + b[1];
const trim = (b) => r1(((b[0] - 128) * 100) / 128);

// Read-only requests. 7E0 = engine ECU, 7E1 = transmission ECU.
export const POLL = [
  { key: 'coolantF', header: '7E0', cmd: '0105', parse: need(1, (b) => c2f(b[0] - 40)) },
  { key: 'iatF', header: '7E0', cmd: '010F', parse: need(1, (b) => c2f(b[0] - 40)) },
  { key: 'rpm', header: '7E0', cmd: '010C', parse: need(2, (b) => w(b) / 4) },
  { key: 'mph', header: '7E0', cmd: '010D', parse: need(1, (b) => r1(b[0] * 0.621371)) },
  { key: 'load', header: '7E0', cmd: '0104', parse: need(1, (b) => r1((b[0] * 100) / 255)) },
  { key: 'throttle', header: '7E0', cmd: '0111', parse: need(1, (b) => r1((b[0] * 100) / 255)) },
  { key: 'maf', header: '7E0', cmd: '0110', parse: need(2, (b) => w(b) / 100) },
  { key: 'stft1', header: '7E0', cmd: '0106', parse: need(1, trim) },
  { key: 'ltft1', header: '7E0', cmd: '0107', parse: need(1, trim) },
  { key: 'stft2', header: '7E0', cmd: '0108', parse: need(1, trim) },
  { key: 'ltft2', header: '7E0', cmd: '0109', parse: need(1, trim) },
  { key: 'volts', header: '7E0', cmd: '0142', parse: need(2, (b) => w(b) / 1000) },
  { key: 'closedLoop', header: '7E0', cmd: '0103', parse: need(1, (b) => (b[0] & 0x02) !== 0) },
  { key: 'mil', header: '7E0', cmd: '0101', parse: need(1, (b) => (b[0] & 0x80) !== 0) },
  // shortcut: ATF request and formula unverified, confirm against OBD Fusion's reading on the truck (Task 5 calibration).
  { key: 'atfF', header: '7E1', cmd: '2182', parse: need(2, (b) => c2f(w(b) / 256 - 40)) },
];

// Returns data bytes after the mode and PID bytes, or null for anything that is not a data reply.
export function parseReply(text) {
  for (const line of String(text).split(/[\r\n]+/)) {
    const hex = line.replace(/[\s>]/g, '').toUpperCase();
    if (/^(41|61)([0-9A-F]{2})+$/.test(hex)) return hex.slice(4).match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
  }
  return null;
}

// Mode 03 reply: 43 then 2-byte pairs; 0000 pairs are padding.
export function parseDtcs(text) {
  const hex = String(text).replace(/[\s>]/g, '').toUpperCase();
  if (!/^43([0-9A-F]{2})*$/.test(hex)) return null;
  return (hex.slice(2).match(/.{4}/g) ?? []).filter((p) => p !== '0000').map((p) => {
    const n = parseInt(p[0], 16);
    return 'PCBU'[n >> 2] + (n & 3) + p.slice(1);
  });
}

// Odometer (PID A6), read once at connect. Many 2020 Toyotas do not answer it; then the service log and trip miles carry the estimate.
export const ODOMETER = { header: '7E0', cmd: '01A6', parse: need(4, (b) => Math.round((((b[0] * 2 ** 24 + b[1] * 2 ** 16 + b[2] * 256 + b[3]) / 10) * 0.621371))) };
