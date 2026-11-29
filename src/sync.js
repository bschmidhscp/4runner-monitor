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

// shortcut: downloads every trip file (with samples) each time, add a summaries index file when this gets slow (100+ trips).
export async function fetchSummaries(cfg, fetchFn = fetch) {
  const list = await fetchFn(api(cfg), { headers: headers(cfg) });
  if (!list.ok) throw new Error(`GitHub ${list.status}`);
  const out = [];
  for (const f of (await list.json()).filter((x) => x.name.endsWith('.json'))) {
    const r = await fetchFn(f.url, { headers: headers(cfg, { Accept: 'application/vnd.github.raw+json' }) });
    if (r.ok) out.push((await r.json()).summary);
  }
  return out;
}
