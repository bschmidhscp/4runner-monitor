// The 2100 view: the scale drawing of the truck redrawn as a point cloud, with each subsystem a hotspot in place.
// Points come from the same SVG paths as the Drive drawing, so the twin keeps its measurements (4 units per inch).
const NS = 'http://www.w3.org/2000/svg';
const VB = [800, 330];
// Where each subsystem sits in the side view (viewBox units): engine bay, battery, radiator, tank, transmission, rear axle.
export const SPOTS = { engine: [626, 150], electrical: [702, 146], cooling: [758, 186], fuel: [302, 228], trans: [452, 226], chassis: [193, 306] }; // chassis sits at the tire's contact patch
const COL = { action: '#ff453a', watch: '#ff9f0a', soon: '#2997ff' };

function sample(svg) {
  // Measure the drawing's own paths in a hidden copy; ground line, dimensions and status zones are not the truck.
  const tmp = document.createElementNS(NS, 'svg'); tmp.setAttribute('viewBox', `0 0 ${VB[0]} ${VB[1]}`);
  tmp.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden';
  for (const n of svg.querySelectorAll('path:not(.ground):not(.zone), circle')) if (!n.closest('.dims, .zones')) tmp.append(n.cloneNode());
  document.body.append(tmp);
  const pts = [];
  for (const n of tmp.children) {
    const len = n.getTotalLength(), step = n.classList.contains('hull') ? 2.4 : n.classList.contains('tire') ? 2.6 : 3.4;
    const w = n.classList.contains('hull') || n.classList.contains('tire') ? 1 : 0.55;
    for (let d = 0; d < len; d += step) { const p = n.getPointAtLength(d); pts.push(p.x, p.y, w); }
  }
  tmp.remove();
  return new Float32Array(pts);
}

export function mountTwin(host, drawing) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cv = host.querySelector('canvas'), ctx = cv.getContext('2d'), pts = sample(drawing);
  let sev = {}, raf = 0, seen = true, hot = null, W = 0, H = 0, dpr = 1;

  // Points sorted by x, so each frame finds the scan band by binary search instead of walking the whole cloud.
  const ord = [...Array(pts.length / 3).keys()].sort((i, j) => pts[i * 3] - pts[j * 3]), xs = ord.map((i) => pts[i * 3]);
  const base = document.createElement('canvas'), bctx = base.getContext('2d');
  let alpha = new Float32Array(ord.length), tint = [];

  // The cloud at rest (status glow and hover) is drawn once per change; frames only add the scan band on top.
  function paintBase() {
    base.width = cv.width; base.height = cv.height; const k = W / VB[0];
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0); bctx.clearRect(0, 0, W, H);
    ord.forEach((i, n) => {
      const x = pts[i * 3], y = pts[i * 3 + 1], w = pts[i * 3 + 2];
      let a = 0.2 + 0.42 * w, c = null;
      for (const [id, [sx, sy]] of Object.entries(SPOTS)) {
        const d = Math.hypot(x - sx, y - sy) * (id === 'chassis' ? 0.6 : 1); // the wheel is a big target
        if (d < 46 && COL[sev[id]]) { c = COL[sev[id]]; a = Math.max(a, 0.95 - d / 70); }
        if (id === hot && d < 60) a = Math.max(a, 1 - d / 80);
      }
      alpha[n] = a; tint[n] = c;
      bctx.globalAlpha = a; bctx.fillStyle = c ?? '#f5f5f7'; const r = dot(w, k); bctx.fillRect(x * k - r / 2, y * k - r / 2, r, r);
    });
  }
  const dot = (w, k) => (w ? 1.1 : 0.8) * (k > 0.9 ? 1 : 0.85);
  const lower = (v) => { let lo = 0, hi = xs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m] < v) lo = m + 1; else hi = m; } return lo; };
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); paintBase(); frame(performance.now());
  }
  function frame(t) {
    if (!W || !H) return; // hidden (Drive tab or Classic view): nothing to draw until the ResizeObserver sees a size
    const k = W / VB[0], scan = reduce ? -1e3 : ((t / 5200) % 1.25) * VB[0] * 1.1 - 40; // one sweep every 6.5 s
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(base, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let n = lower(scan - 24), end = lower(scan + 24); n < end; n++) {
      const i = ord[n], x = pts[i * 3], y = pts[i * 3 + 1], w = pts[i * 3 + 2], ds = Math.abs(x - scan);
      ctx.globalAlpha = Math.min(1, alpha[n] + (1 - ds / 24) * 0.6) - alpha[n]; // add only the lift; the base already holds the rest
      ctx.fillStyle = tint[n] ?? '#f5f5f7'; const r = dot(w, k); ctx.fillRect(x * k - r / 2, y * k - r / 2, r, r);
    }
    ctx.globalAlpha = 1;
  }
  const loop = (t) => { frame(t); raf = seen && !document.hidden && !reduce ? requestAnimationFrame(loop) : 0; };
  const wake = () => { if (!raf && seen && !document.hidden && !reduce) raf = requestAnimationFrame(loop); };
  new ResizeObserver(size).observe(cv);
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; wake(); }).observe(cv);
  document.addEventListener('visibilitychange', wake);

  // Hovering a system anywhere in the twin (hotspot or readout) lights its region of the cloud.
  host.addEventListener('pointerover', (e) => { const s = e.target.closest('[data-sys]')?.dataset.sys ?? null; if (s !== hot) { hot = s; host.querySelectorAll('[data-sys]').forEach((n) => n.classList.toggle('lit', n.dataset.sys === s)); paintBase(); frame(performance.now()); } });
  host.addEventListener('pointerleave', () => { hot = null; host.querySelectorAll('.lit').forEach((n) => n.classList.remove('lit')); paintBase(); frame(performance.now()); });

  return { update(next) { sev = next; if (W) paintBase(); frame(performance.now()); wake(); } };
}
