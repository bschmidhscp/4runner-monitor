import test from 'node:test';
import assert from 'node:assert/strict';
import { closeTrip, uploadPending, fetchSummaries, fetchTrip, loadService, saveService } from '../src/sync.js';
import { simulateDrive } from '../src/sim.js';

function memStore() {
  const samples = new Map(), trips = new Map();
  return {
    async addSample(id, s) { (samples.get(id) ?? samples.set(id, []).get(id)).push(s); },
    async getSamples(id) { return samples.get(id) ?? []; },
    async putTrip(r) { trips.set(r.id, r); },
    async listTrips() { return [...trips.values()]; },
    async pendingUploads() { return [...trips.values()].filter((t) => !t.uploaded); },
    async markUploaded(id) { trips.get(id).uploaded = true; },
  };
}
const cfg = { owner: 'me', repo: '4runner-data', token: 'tok-SECRET' };
async function withTrip() {
  const st = memStore();
  for (const s of simulateDrive({ durationS: 300 })) await st.addSample('T1', s);
  await closeTrip(st, 'T1', []);
  return st;
}

test('closeTrip keeps samples after disconnect', async () => {
  const st = await withTrip();
  const [r] = await st.listTrips();
  assert.equal(r.uploaded, false);
  assert.ok(r.summary.miles > 0);
  assert.equal((await st.getSamples('T1')).length, 300);
});
test('upload sends one PUT per pending trip', async () => {
  const st = await withTrip(), calls = [];
  const res = await uploadPending(st, cfg, async (url, o) => { calls.push([url, o]); return { ok: true, status: 201 }; });
  assert.equal(res.uploaded, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://api.github.com/repos/me/4runner-data/contents/trips/T1.json');
  assert.equal(calls[0][1].method, 'PUT');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer tok-SECRET');
  assert.equal((await st.pendingUploads()).length, 0);
  assert.ok(!calls[0][0].includes('SECRET') && !calls[0][1].body.includes('SECRET'));
});
test('failed upload stays queued', async () => {
  const st = await withTrip();
  const res = await uploadPending(st, cfg, async () => { throw new Error('offline'); });
  assert.deepEqual(res, { uploaded: 0, failed: 1 });
  assert.equal((await st.pendingUploads()).length, 1);
});
test('existing file counts as uploaded', async () => {
  const st = await withTrip();
  const res = await uploadPending(st, cfg, async () => ({ ok: false, status: 422 }));
  assert.equal(res.uploaded, 1);
});
test('fetchSummaries reads each trip file', async () => {
  const f = async (url) => url.endsWith('/trips')
    ? { ok: true, json: async () => [{ name: 'a.json', url: 'u-a' }] }
    : { ok: true, json: async () => ({ summary: { id: 'a' }, samples: [] }) };
  assert.deepEqual(await fetchSummaries(cfg, f), [{ id: 'a' }]);
});
test('fetchSummaries skips files already cached by sha', async () => {
  let gets = 0;
  const f = async (url) => url.endsWith('/trips')
    ? { ok: true, json: async () => [{ name: 'a.json', url: 'u-a', sha: 's1' }] }
    : (gets++, { ok: true, json: async () => ({ summary: { id: 'a' } }) });
  const cache = {};
  await fetchSummaries(cfg, f, cache); await fetchSummaries(cfg, f, cache);
  assert.equal(gets, 1);
});
test('fetchTrip returns summary and samples', async () => {
  const t = await fetchTrip(cfg, 'T1', async (url) => ({ ok: url.endsWith('/trips/T1.json'), json: async () => ({ summary: {}, samples: [1] }) }));
  assert.deepEqual(t.samples, [1]);
});
test('service log round-trips through the private repo, including non-ASCII notes', async () => {
  let stored = null;
  const f = async (url, o = {}) => {
    assert.ok(url.endsWith('/repos/me/4runner-data/contents/service.json'));
    if (o.method === 'PUT') { stored = JSON.parse(o.body); assert.ok(!o.body.includes('SECRET')); return { ok: true, json: async () => ({ content: { sha: 'new' } }) }; }
    return stored ? { ok: true, status: 200, json: async () => ({ content: stored.content, sha: 'new' }) } : { ok: false, status: 404 };
  };
  assert.deepEqual(await loadService(cfg, f), { log: null, sha: null });
  const log = { entries: [{ id: 'a', date: '2023-03-14', notes: 'Rotor 1.300 in, 0W-20 °' }] };
  assert.equal(await saveService(cfg, log, null, f), 'new');
  assert.deepEqual((await loadService(cfg, f)).log, log);
});
