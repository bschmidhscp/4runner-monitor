import test from 'node:test';
import assert from 'node:assert/strict';
import { schedule, odometer, milesPerWeek, addServiceContext, mergeLogs } from '../src/maintenance.js';

const NOW = Date.parse('2025-05-20T12:00:00Z');
// Invented record with the same shape as a real one: dealer service, an inspection, an approximate odometer reading.
const log = [
  { id: 'a', date: '2023-03-14', odo: 31200, title: 'Certified pre-owned reconditioning', items: ['oil', 'tires', 'align', 'wipers', 'multipoint'] },
  { id: 'b', date: '2023-04-02', odo: 31260, title: 'DC emissions inspection', items: ['inspection'], goodUntil: '2025-04-02' },
  { id: 'c', date: '2025-05-20', odo: 41900, title: 'Odometer, approximate', items: ['odometer'], approx: true },
];
const odo = odometer(log, [], null);
const due = (k) => schedule(log, odo, NOW, 100).find((x) => x.kind === k);

test('odometer is the latest reading plus trip miles since', () => {
  assert.equal(odo.miles, 41900);
  assert.equal(odometer(log, [{ id: '2025-05-21T10:00:00Z', miles: 12.4 }], null).miles, 41912);
  assert.equal(odometer(log, [], { miles: 42200, t: NOW }).miles, 42200);
});
test('oil change from over a year ago is overdue by date and miles', () => {
  assert.equal(due('oil').status, 'overdue');
  assert.match(due('oil').text, /Mar 14, 2023 at 31,200 mi/);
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
  assert.ok(Math.abs(due('cabin').eta - 181) < 0.5, '18,100 miles at 100 a week is about 181 weeks');
});
test('state inspection expires on its good-until date', () => assert.equal(due('inspection').status, 'overdue'));
test('transmission fluid replacement is shown as conditional, not due', () => assert.equal(due('atf').status, 'conditional'));
test('miles per week comes from odometer readings when there are few trips', () => assert.ok(Math.abs(milesPerWeek(log, []) - 93.8) < 1));
test('findings pick up service context', () => {
  const an = { items: [{ since: '2023-03-16T00:00:00Z', detail: 'Fuel economy stepped down.' }], hypotheses: [{ keys: ['keyOnVolts'], detail: 'The battery is aging.' }, { keys: ['cruiseAtfDeltaF'], detail: 'Hot.' }] };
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
test('oil follows the short-cold-trip interval: 6 months even with few miles', () => {
  const l = [{ id: 'x', date: '2025-01-01', odo: 40000, title: 'Oil', items: ['oil'] }, { id: 'y', date: '2025-07-15', odo: 43000, title: 'Odometer', items: ['odometer'] }];
  const oil = schedule(l, odometer(l, [], null), Date.parse('2025-07-15T12:00:00Z'), 100).find((x) => x.kind === 'oil');
  assert.equal(oil.dueMiles, 45000);
  assert.equal(oil.status, 'overdue', 'six months passed with only 3,000 miles');
});
