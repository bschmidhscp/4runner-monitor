import test from 'node:test';
import assert from 'node:assert/strict';
import { liveInsights, tripDebrief, trendInsights, trimMeaning, typicalOf } from '../src/insights.js';
import { simulateDrive } from '../src/sim.js';
import { summarizeTrip } from '../src/trip.js';

const base = { coolantF: 195, atfF: 190, rpm: 750, mph: 0, volts: 14.1, stft1: 0, ltft1: 0, stft2: 0, ltft2: 0, closedLoop: true, mil: false, dtcs: [], iatF: 75, maf: 4 };
const run = (n, f = () => ({})) => Array.from({ length: n }, (_, i) => ({ ...base, t: i * 1000, ...f(i) }));
const item = (r, word) => r.items.find((i) => i.title.includes(word));

test('rising ATF is projected to its limit', () => {
  const r = liveInsights(run(240, (i) => ({ atfF: 200 + i / 30 })));
  const a = item(r, 'climbing');
  assert.ok(a && a.level === 'watch');
  assert.match(a.detail, /220 °F in about \d+ min/);
  assert.equal(r.level, 'watch');
});
test('steady normal drive says everything is fine', () => {
  const r = liveInsights(run(240));
  assert.equal(r.level, 'good');
  assert.equal(r.text, 'Everything looks normal.');
});
test('fuel trim meaning points at the bank', () => {
  assert.match(trimMeaning(9, 1).detail, /bank 1/);
  assert.match(trimMeaning(8, 7).detail, /Both banks are short/);
  assert.match(trimMeaning(-8, -7).detail, /cutting fuel/);
  assert.equal(trimMeaning(null, 1), null);
});
test('slow warm-up is called out against usual', () => {
  const r = liveInsights(run(720, () => ({ coolantF: 150, closedLoop: false })), { warmupMin: 7.7 });
  assert.match(item(r, 'Slow to warm up').detail, /P0128/);
});
test('stored code gets a plain explanation', () => {
  const r = liveInsights(run(10, () => ({ dtcs: ['P0171'] })));
  assert.match(item(r, 'P0171').detail, /lean/);
});
test('all-null readings do not throw or invent insights', () => {
  const nulls = run(100, () => ({ coolantF: null, atfF: null, volts: null, rpm: null, maf: null, closedLoop: null, dtcs: null, mil: null }));
  assert.doesNotThrow(() => liveInsights(nulls));
  assert.equal(liveInsights(nulls).items.length, 0);
});
test('trip debrief: normal trip is ok, alert trip is not', () => {
  const s = summarizeTrip(simulateDrive({ durationS: 1200 }), []);
  assert.equal(tripDebrief(s, typicalOf([s, s, s])).ok, true);
  assert.equal(tripDebrief({ ...s, alerts: ['atf-alert'] }).ok, false);
});
test('typicalOf needs 3 trips', () => assert.equal(typicalOf([{}, {}]), null));
test('trend insight reports a steady climb per month', () => {
  const trips = Array.from({ length: 12 }, (_, i) => ({ id: new Date(Date.UTC(2026, 0, 1 + i * 7)).toISOString(), cruiseAtfDeltaF: 120 + i * 2 }));
  const t = trendInsights(trips);
  assert.equal(t.length, 1);
  assert.match(t[0].text, /up about/);
});
