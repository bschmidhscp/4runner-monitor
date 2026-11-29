import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTrip } from '../src/trip.js';
import { simulateDrive } from '../src/sim.js';

test('summary of sim drive', () => {
  const s = summarizeTrip(simulateDrive({ durationS: 1200 }), []);
  assert.ok(s.miles > 5);
  assert.ok(s.warmupMin > 6 && s.warmupMin < 10);
  assert.ok(s.peakAtfF <= 200);
  assert.ok(Math.abs(s.keyOnVolts - 12.6) < 0.01);
  assert.ok(s.idleTrimB1 !== null && s.cruiseTrimB1 !== null);
});
test('summary tolerates nulls', () => {
  const s = summarizeTrip(simulateDrive({ durationS: 300 }).map((x) => ({ ...x, atfF: null })), []);
  assert.equal(s.avgAtfF, null);
  assert.equal(s.peakAtfF, null);
});
test('summary has ambient-normalized ATF and mpg', () => {
  const s = summarizeTrip(simulateDrive({ durationS: 1200 }), []);
  assert.ok(s.cruiseAtfDeltaF > 100 && s.cruiseAtfDeltaF < 130);
  assert.ok(s.mpg > 10 && s.mpg < 40);
});
