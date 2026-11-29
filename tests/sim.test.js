import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateDrive } from '../src/sim.js';
import { createAlertEngine } from '../src/alerts.js';

const seen = (faults) => {
  const e = createAlertEngine(), ids = new Set();
  for (const s of simulateDrive({ durationS: 900, faults })) e.update(s).forEach((a) => ids.add(a.id));
  return ids;
};

test('sim normal drive raises no alerts', () => assert.equal(seen([]).size, 0));
test('sim faults raise their alerts', () => {
  assert.ok(seen(['atf-hot']).has('atf-alert'));
  assert.ok(seen(['charging-low']).has('charge-alert'));
  assert.ok(seen(['lean-b1']).has('trim-b1-alert'));
  assert.ok(seen(['dtc']).has('mil'));
});
