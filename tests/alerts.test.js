import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertEngine } from '../src/alerts.js';

const base = { coolantF: 195, atfF: 180, rpm: 750, mph: 0, volts: 14.1, stft1: 0, ltft1: 0, stft2: 0, ltft2: 0, closedLoop: true, mil: false, dtcs: [] };
// run n samples at 1 s steps, return alert ids after the last one
function run(eng, n, changes = {}, t0 = 0) {
  let out = [];
  for (let i = 0; i < n; i++) out = eng.update({ ...base, ...changes, t: t0 + i * 1000 });
  return out.map((a) => a.id);
}

test('atf alert fires after 30 s above 230', () => {
  assert.ok(!run(createAlertEngine(), 29, { atfF: 236 }).includes('atf-alert'));
  assert.ok(run(createAlertEngine(), 31, { atfF: 236 }).includes('atf-alert'));
});
test('atf critical fires immediately', () => {
  assert.ok(run(createAlertEngine(), 1, { atfF: 252 }).includes('atf-critical'));
});
test('alert clears when reading recovers', () => {
  const e = createAlertEngine();
  run(e, 31, { atfF: 236 });
  assert.ok(!run(e, 1, { atfF: 200 }, 40000).includes('atf-alert'));
});
test('context gates block cold-start alerts', () => {
  assert.deepEqual(run(createAlertEngine(), 300, { coolantF: 60, closedLoop: false, stft1: 20, ltft1: 5 }), []);
});
test('null readings never alert', () => {
  const e = createAlertEngine();
  run(e, 20, { atfF: 236 });
  assert.ok(!run(e, 300, { atfF: null }, 20000).includes('atf-alert'));
  // timer reset: 25 s of heat after the gap is not enough
  assert.ok(!run(e, 25, { atfF: 236 }, 400000).includes('atf-alert'));
});
test('trim alert needs warm closed loop', () => {
  assert.ok(run(createAlertEngine(), 62, { stft1: 12, ltft1: 5 }).includes('trim-b1-alert'));
  assert.ok(!run(createAlertEngine(), 62, { stft1: 12, ltft1: 5, closedLoop: false }).includes('trim-b1-alert'));
});
test('new DTC alerts', () => {
  const e = createAlertEngine();
  e.update({ ...base, t: 0, dtcs: [] });
  const a = e.update({ ...base, t: 1000, dtcs: ['P0171'] }).find((x) => x.id === 'mil');
  assert.ok(a && a.message.includes('P0171'));
});
