import { summarizeTrip } from './trip.js';

export async function closeTrip(store, tripId, alertsSeen) {
  const samples = await store.getSamples(tripId);
  if (!samples.length) return null;
  const rec = { id: tripId, summary: { ...summarizeTrip(samples, alertsSeen), id: tripId }, uploaded: false };
  await store.putTrip(rec);
  return rec;
}

const api = (cfg) => `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/trips`;
const headers = (cfg, extra) => ({ Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', ...extra });

export async function uploadPending(store, cfg, fetchFn = fetch) {
  let uploaded = 0, failed = 0;
  for (const rec of await store.pendingUploads()) {
    try {
      const json = JSON.stringify({ summary: rec.summary, samples: await store.getSamples(rec.id) });
      const res = await fetchFn(`${api(cfg)}/${rec.id}.json`, {
        method: 'PUT', headers: headers(cfg),
        body: JSON.stringify({ message: `trip ${rec.id}`, content: btoa(json) }), // trip data is ASCII-only JSON
      });
      if (res.ok || res.status === 422) { await store.markUploaded(rec.id); uploaded++; } else failed++;
    } catch { failed++; }
  }
  return { uploaded, failed };
}

// cache maps file sha -> summary, so only new or changed trip files are downloaded.
export async function fetchSummaries(cfg, fetchFn = fetch, cache = {}) {
  const list = await fetchFn(api(cfg), { headers: headers(cfg) });
  if (!list.ok) throw new Error(`GitHub ${list.status}`);
  const out = [];
  for (const f of (await list.json()).filter((x) => x.name.endsWith('.json'))) {
    if (!cache[f.sha]) {
      const r = await fetchFn(f.url, { headers: headers(cfg, { Accept: 'application/vnd.github.raw+json' }) });
      if (!r.ok) continue;
      cache[f.sha] = (await r.json()).summary;
    }
    out.push(cache[f.sha]);
  }
  return out;
}

export async function fetchTrip(cfg, id, fetchFn = fetch) {
  const r = await fetchFn(`${api(cfg)}/${id}.json`, { headers: headers(cfg, { Accept: 'application/vnd.github.raw+json' }) });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.json();
}

// Service log: one JSON file in the private data repo, never in the public code repo.
const b64 = { enc: (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))), dec: (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0))) };
const svcUrl = (cfg) => `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/service.json`;

export async function loadService(cfg, fetchFn = fetch) {
  const r = await fetchFn(svcUrl(cfg), { headers: headers(cfg) });
  if (r.status === 404) return { log: null, sha: null };
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  const j = await r.json();
  return { log: JSON.parse(b64.dec(j.content)), sha: j.sha };
}

export async function saveService(cfg, log, sha, fetchFn = fetch) {
  const r = await fetchFn(svcUrl(cfg), { method: 'PUT', headers: headers(cfg), body: JSON.stringify({ message: 'service log', content: b64.enc(JSON.stringify(log, null, 2)), ...(sha ? { sha } : {}) }) });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return (await r.json()).content.sha;
}
