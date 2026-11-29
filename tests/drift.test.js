import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDrift } from '../src/drift.js';

const trips = (n, f) => Array.from({ length: n }, (_, i) => ({ id: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, cruiseAtfDeltaF: 175, keyOnVolts: 12.6, ...f(i) }));

test('drift silent under 15 trips', () => {
  assert.deepEqual(detectDrift(trips(14, (i) => ({ cruiseAtfDeltaF: i < 4 ? 175 : 200 }))), []);
});
test('drift flags ATF rise', () => {
  const f = detectDrift(trips(20, (i) => ({ cruiseAtfDeltaF: i < 10 ? 175 : 188 })));
  assert.equal(f.length, 1);
  assert.equal(f[0].metric, 'cruiseAtfDeltaF');
});
test('drift ignores voltage rise', () => {
  assert.deepEqual(detectDrift(trips(20, (i) => ({ keyOnVolts: i < 10 ? 12.6 : 12.9 }))), []);
});
test('drift flags voltage drop', () => {
  assert.equal(detectDrift(trips(20, (i) => ({ keyOnVolts: i < 10 ? 12.6 : 12.3 }))).length, 1);
});
