import test from 'node:test';
import assert from 'node:assert/strict';
import { adjust, changePoint, analyze, MODELS, diagnose, signature, AXES } from '../src/analysis.js';

// Deterministic jitter so the tests do not flake.
const jit = (i, a) => a * Math.sin(i * 12.9898) * Math.cos(i * 4.1414);
const id = (i) => new Date(Date.UTC(2026, 0, 1 + i * 3)).toISOString();
const trips = (n, f) => Array.from({ length: n }, (_, i) => ({ id: id(i), alerts: [], ...f(i) }));

test('winter does not look like a failing thermostat', () => {
  // air gets colder every trip, so warm-up legitimately gets longer
  const t = trips(24, (i) => { const iat = 80 - i * 1.6; return { startIatF: iat, avgIatF: iat, warmupMin: 6 + (70 - iat) * 0.08 + jit(i, 0.15) }; });
  const r = analyze(t);
  assert.equal(r.items.find((x) => x.key === 'warmupMin'), undefined);
  const a = adjust(t, MODELS.find((m) => m.key === 'warmupMin'));
  assert.ok(a.r2 > 0.9 && a.used.includes('startIatF'));
});
test('a real step is found and dated', () => {
  const t = trips(24, (i) => ({ cruiseLoad: 40 + (i % 7) * 3, cruiseMph: 62, cruiseAtfDeltaF: 95 + 0.8 * (40 + (i % 7) * 3 - 50) + (i >= 15 ? 12 : 0) + jit(i, 1.2) }));
  const f = analyze(t).items.find((x) => x.key === 'cruiseAtfDeltaF');
  assert.ok(f && f.kind === 'step' && f.worse);
  assert.equal(f.since, id(15));
  assert.match(f.detail, /after allowing for engine load and speed/);
  assert.ok(Math.abs(f.shift) / f.a.sigma > 5, 'scatter is measured on the baseline, not inflated by the step');
});
test('too little data says nothing', () => assert.deepEqual(analyze(trips(8, () => ({ mpg: 20 }))).items, []));
test('a falling battery gets a projection and a diagnosis', () => {
  const t = trips(30, (i) => ({ startIatF: 60, avgIatF: 60, keyOnVolts: 12.7 - i * 0.008 + jit(i, 0.01), avgChargeVolts: 14.1 + jit(i, 0.03) }));
  const r = analyze(t);
  assert.ok(r.projections.find((p) => p.key === 'keyOnVolts'));
  assert.ok(r.hypotheses.some((h) => /battery/i.test(h.title)));
});
test('change point needs a real step', () => {
  assert.ok(Math.abs(changePoint([...Array(10).fill(0), ...Array(10).fill(5)].map((v, i) => v + jit(i, 0.3))).t) > 10);
  assert.ok(Math.abs(changePoint(Array.from({ length: 20 }, (_, i) => jit(i, 1))).t) < 4);
});
test('two banks drifting together point at something shared', () => {
  assert.match(diagnose(['idleTrimB1', 'idleTrimB2'])[0].detail, /shared/);
  assert.match(diagnose(['idleTrimB1'])[0].detail, /One bank/);
});
test('signature bulges on the axis that changed and stays calm elsewhere', () => {
  const t = trips(24, (i) => ({ cruiseLoad: 40 + ((i * 5) % 11) * 2, cruiseMph: 62, cruiseAtfDeltaF: 95 + (i >= 15 ? 12 : 0) + jit(i, 1.2), mpg: 21 + jit(i, 0.5) }));
  const an = analyze(t), sig = signature(an, t), last = sig.values.at(-1), atf = AXES.findIndex((a) => a.label === 'Transmission'), mpg = AXES.findIndex((a) => a.label === 'Economy');
  assert.ok(last[atf] > 5, 'transmission axis is far outside normal');
  assert.ok(Math.abs(last[mpg]) < 3, 'economy axis stays near normal');
  assert.ok(sig.values[3][atf] < 3, 'early trips were normal');
});
test('hypotheses carry the work to do and how soon', () => {
  const t = trips(24, (i) => ({ cruiseLoad: 40 + ((i * 5) % 11) * 2, cruiseMph: 62, cruiseAtfDeltaF: 95 + (i >= 15 ? 12 : 0) + jit(i, 1.2) }));
  const h = analyze(t).hypotheses[0];
  assert.match(h.work, /transmission fluid/i);
  assert.ok(h.when === 'Now' || h.when === 'Soon');
});
test('idle and highway trim on the same bank is still one bank', () => {
  assert.match(diagnose(['idleTrimB1', 'cruiseTrimB1'])[0].title, /bank 1/);
  assert.match(diagnose(['idleTrimB1', 'cruiseTrimB2'])[0].title, /both banks/);
});
