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

  function size() {
    dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); frame(performance.now());
  }
  function frame(t) {
    const k = W / VB[0], scan = reduce ? -1 : ((t / 5200) % 1.25) * VB[0] * 1.1 - 40; // one sweep every 6.5 s
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < pts.length; i += 3) {
      const x = pts[i], y = pts[i + 1], w = pts[i + 2];
      let a = 0.2 + 0.42 * w, c = null;
      for (const [id, [sx, sy]] of Object.entries(SPOTS)) {
        const d = Math.hypot(x - sx, y - sy) * (id === 'chassis' ? 0.6 : 1); // the wheel is a big target
        if (d < 46 && COL[sev[id]]) { c = COL[sev[id]]; a = Math.max(a, 0.95 - d / 70); }
        if (id === hot && d < 60) a = Math.max(a, 1 - d / 80);
      }
      const ds = Math.abs(x - scan); if (ds < 24) a = Math.min(1, a + (1 - ds / 24) * 0.6);
      ctx.globalAlpha = a; ctx.fillStyle = c ?? '#f5f5f7';
      const r = (w ? 1.1 : 0.8) * (k > 0.9 ? 1 : 0.85);
      ctx.fillRect(x * k - r / 2, y * k - r / 2, r, r);
    }
    if (scan > 0 && scan < VB[0]) { ctx.globalAlpha = 0.18; ctx.fillStyle = '#2997ff'; ctx.fillRect(scan * k, 0, 1, H); }
    ctx.globalAlpha = 1;
  }
  const loop = (t) => { frame(t); raf = seen && !document.hidden && !reduce ? requestAnimationFrame(loop) : 0; };
  const wake = () => { if (!raf && seen && !document.hidden && !reduce) raf = requestAnimationFrame(loop); };
  new ResizeObserver(size).observe(cv);
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; wake(); }).observe(cv);
  document.addEventListener('visibilitychange', wake);

  // Hovering a system anywhere in the twin (hotspot or readout) lights its region of the cloud.
  host.addEventListener('pointerover', (e) => { const s = e.target.closest('[data-sys]')?.dataset.sys ?? null; if (s !== hot) { hot = s; host.querySelectorAll('[data-sys]').forEach((n) => n.classList.toggle('lit', n.dataset.sys === s)); if (reduce) frame(0); } });
  host.addEventListener('pointerleave', () => { hot = null; host.querySelectorAll('.lit').forEach((n) => n.classList.remove('lit')); if (reduce) frame(0); });

  return { update(next) { sev = next; frame(performance.now()); wake(); } };
}
