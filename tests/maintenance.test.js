import test from 'node:test';
import assert from 'node:assert/strict';
import { schedule, odometer, milesPerWeek, addServiceContext, mergeLogs } from '../src/maintenance.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');
// The real record: dealer reconditioning and DC inspection in late 2024, about 57,000 miles now.
const log = [
  { id: 'a', date: '2024-10-07', odo: 46403, title: 'Certified pre-owned reconditioning', items: ['oil', 'tires', 'align', 'wipers', 'multipoint'] },
  { id: 'b', date: '2024-11-21', odo: 46435, title: 'DC emissions inspection', items: ['inspection'], goodUntil: '2026-11-21' },
  { id: 'c', date: '2026-11-29', odo: 57000, title: 'Odometer, approximate', items: ['odometer'], approx: true },
];
const odo = odometer(log, [], null);
const due = (k) => schedule(log, odo, NOW, 100).find((x) => x.kind === k);

test('odometer is the latest reading plus trip miles since', () => {
  assert.equal(odo.miles, 57000);
  assert.equal(odometer(log, [{ id: '2026-11-30T10:00:00Z', miles: 12.4 }], null).miles, 57012);
  assert.equal(odometer(log, [], { miles: 57300, t: NOW }).miles, 57300);
});
test('oil change from Oct 2024 is overdue by date and miles', () => {
  assert.equal(due('oil').status, 'overdue');
  assert.match(due('oil').text, /Oct 7, 2024 at 46,403 mi/);
});
test('rotation with no record says so instead of guessing', () => {
  assert.equal(due('rotate').status, 'unknown');
  assert.match(due('rotate').text, /None on record/);
});
test('unrecorded milestone items follow the factory schedule', () => {
  assert.equal(due('cabin').dueMiles, 60000);
  assert.equal(due('belts').dueMiles, 60000);
  assert.equal(due('plugs').dueMiles, 120000);
  assert.equal(due('coolant').dueMiles, 100000);
  assert.ok(Math.abs(due('cabin').eta - 30) < 0.5, '3,000 miles at 100 a week is about 30 weeks');
});
test('state inspection expires on its good-until date', () => assert.equal(due('inspection').status, 'overdue'));
test('transmission fluid replacement is shown as conditional, not due', () => assert.equal(due('atf').status, 'conditional'));
test('miles per week comes from odometer readings when there are few trips', () => assert.ok(Math.abs(milesPerWeek(log, []) - 94.7) < 1));
test('findings pick up service context', () => {
  const an = { items: [{ since: '2024-10-09T00:00:00Z', detail: 'Fuel economy stepped down.' }], hypotheses: [{ keys: ['keyOnVolts'], detail: 'The battery is aging.' }, { keys: ['cruiseAtfDeltaF'], detail: 'Hot.' }] };
  addServiceContext(an, log, NOW);
  assert.match(an.items[0].detail, /lines up with certified pre-owned reconditioning/);
  assert.match(an.hypotheses[0].detail, /No battery replacement is on record/);
  assert.match(an.hypotheses[1].detail, /No transmission fluid service is on record/);
});
test('merging keeps both sides and the newer copy of an edited entry', () => {
  const m = mergeLogs({ entries: [{ id: 'x', date: '2025-01-01', updated: '1' }] }, { entries: [{ id: 'x', date: '2025-01-01', updated: '2', odo: 5 }, { id: 'y', date: '2025-02-01' }] });
  assert.equal(m.entries.length, 2);
  assert.equal(m.entries.find((e) => e.id === 'x').odo, 5);
});
