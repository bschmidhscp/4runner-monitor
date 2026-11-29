import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.js';
import { schedule, odometer } from '../src/maintenance.js';
import { buildCases, repairPlan, systemStatus, SYSTEMS } from '../src/diagnose.js';

const NOW = Date.parse('2025-05-20T12:00:00Z');
const jit = (i, a) => a * Math.sin(i * 12.9898) * Math.cos(i * 4.1414);
const trips = Array.from({ length: 24 }, (_, i) => ({ id: new Date(Date.UTC(2025, 1, 1 + i * 4)).toISOString(), alerts: [], miles: 10, cruiseLoad: 40 + ((i * 5) % 11) * 2, cruiseMph: 62,
  cruiseAtfDeltaF: 95 + 0.8 * (40 + ((i * 5) % 11) * 2 - 50) + (i >= 15 ? 12 : 0) + jit(i, 1.2) }));
// Invented record: oil long ago, no battery or transmission service, inspection still valid.
const log = [
  { id: 'a', date: '2023-03-14', odo: 31200, title: 'Dealer service', items: ['oil', 'multipoint'] },
  { id: 'b', date: '2024-06-01', odo: 38000, title: 'Inspection', items: ['inspection'], goodUntil: '2026-06-01' },
  { id: 'c', date: '2025-01-20', odo: 57000, title: 'Odometer', items: ['odometer'] },
];
const an = analyze(trips), odo = odometer(log, trips, null), maint = schedule(log, odo, NOW, 100);
const cases = buildCases({ an, maint, entries: log, odo, now: NOW });

test('the data case leads, with the record evidence for the same part', () => {
  const c = cases[0];
  assert.equal(c.system, 'trans');
  assert.equal(c.severity, 'action');
  assert.equal(c.confidence, 'High');
  assert.ok(c.evidence.some((e) => /Transmission fluid: none on record/.test(e.text)));
  assert.ok(c.evidence.some((e) => e.ref.type === 'measure' && e.ref.key === 'cruiseAtfDeltaF'));
});
test('overdue service becomes a case with miles and months since', () => {
  const c = cases.find((x) => x.id === 's-oil');
  assert.equal(c.severity, 'action');
  assert.match(c.summary, /months since the last one on record/);
});
test('battery age is flagged from the record alone, with low confidence', () => {
  const c = cases.find((x) => x.id === 'battery-age');
  assert.ok(c && c.confidence === 'Low');
  assert.ok(c.evidence.some((e) => /multipoint/.test(e.text)));
});
test('the plan puts urgent work in the next visit and scheduled items at the next milestone', () => {
  const plan = repairPlan(cases, maint, odo), now = plan.find((v) => v.id === 'now'), next = plan.find((v) => v.id === 'next');
  assert.ok(now.jobs.some((j) => /transmission fluid/i.test(j.label)));
  assert.ok(now.jobs.some((j) => /oil and filter/i.test(j.label)));
  assert.match(next.title, /60,000-mile service/);
  assert.ok(next.jobs.some((j) => /cabin air filter/i.test(j.label)));
});
test('system status follows its worst case', () => {
  assert.equal(systemStatus(SYSTEMS.find((s) => s.id === 'trans'), cases, maint, an).sev, 'action');
  assert.equal(systemStatus(SYSTEMS.find((s) => s.id === 'cooling'), cases, maint, an).sev, 'nominal');
});
test('an empty record raises no "not on record" cases', () => {
  const empty = buildCases({ an: analyze([]), maint: schedule([], null, NOW, null), entries: [], odo: null, now: NOW });
  assert.deepEqual(empty, []);
});
