import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTrip, healthReport } from '../src/trip.js';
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
test('health report all normal', () => {
  const r = healthReport(summarizeTrip(simulateDrive({ durationS: 300 }), []), []);
  assert.equal(r.ok, true);
});
test('health report lists alerts and drift', () => {
  const r = healthReport({ alerts: ['atf-alert'] }, [{ message: 'ATF running hotter' }]);
  assert.equal(r.ok, false);
  assert.equal(r.lines.length, 2);
});
