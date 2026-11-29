// IndexedDB wrapper. Samples are written one per poll so a dead tab loses nothing.
const wrap = (req) => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });

export async function openStore() {
  const db = await wrap(Object.assign(indexedDB.open('monitor', 1), {
    onupgradeneeded: (e) => {
      e.target.result.createObjectStore('samples', { autoIncrement: true }).createIndex('trip', 'tripId');
      e.target.result.createObjectStore('trips', { keyPath: 'id' });
    },
  }));
  const os = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);
  const trips = () => wrap(os('trips').getAll());
  return {
    addSample: (tripId, s) => wrap(os('samples', 'readwrite').add({ ...s, tripId })),
    async getSamples(tripId) { return (await wrap(os('samples').index('trip').getAll(tripId))).map(({ tripId: _, ...s }) => s); },
    putTrip: (r) => wrap(os('trips', 'readwrite').put(r)),
    listTrips: trips,
    async pendingUploads() { return (await trips()).filter((t) => !t.uploaded); },
    async markUploaded(id) { const r = await wrap(os('trips').get(id)); r.uploaded = true; await wrap(os('trips', 'readwrite').put(r)); },
    async orphanTripIds() { // trips with samples but no summary (tab died mid-drive)
      const have = new Set((await trips()).map((t) => t.id));
      return [...new Set((await wrap(os('samples').getAll())).map((s) => s.tripId))].filter((id) => !have.has(id));
    },
  };
}
