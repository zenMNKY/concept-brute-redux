// CSP-style curve editor: points carry a draggable control-hull handle
// (Bézier tangent arm). Drag a point to move it, drag its hollow handle to
// shape the curve through it; tap the line to add, drag a middle point far
// out to remove it. Endpoints move up/down only, like Clip Studio Paint.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Natural cubic spline, straight line with two points.
export function evalPoints(points, x) {
  const p = points, n = p.length - 1;
  x = clamp01(x);
  if (x <= p[0][0]) return p[0][1];
  if (x >= p[n][0]) return p[n][1];
  let i = 0;
  while (i < n - 1 && x > p[i + 1][0]) i++;
  const h = (k) => Math.max(1e-4, p[k + 1][0] - p[k][0]);
  const m = new Array(n + 1).fill(0);
  if (n > 1) {
    const c = [], d = [];
    for (let k = 1; k < n; k++) {
      const a = h(k - 1), b = 2 * (h(k - 1) + h(k)), cc = h(k);
      const rhs = 6 * ((p[k + 1][1] - p[k][1]) / h(k) - (p[k][1] - p[k - 1][1]) / h(k - 1));
      const den = b - a * (c[k - 1] || 0);
      c[k] = cc / den;
      d[k] = (rhs - a * (d[k - 1] || 0)) / den;
    }
    for (let k = n - 1; k >= 1; k--) m[k] = d[k] - c[k] * m[k + 1];
  }
  const hi = h(i), A = (p[i + 1][0] - x) / hi, B = 1 - A;
  return clamp01(A * p[i][1] + B * p[i + 1][1] + ((A * A * A - A) * m[i] + (B * B * B - B) * m[i + 1]) * hi * hi / 6);
}

// ---------------------------------------------------------------------------
// CSP-style Bézier point model.
// A point is [x, y, hx, hy] where (hx, hy) is the handle offset in curve
// space. Handles are mirror-symmetric around the point (C1 continuity).
export function bezEval(points, x) {
  const n = points.length - 1;
  if (n < 1) return 0;
  if (x <= points[0][0]) return points[0][1];
  if (x >= points[n][0]) return points[n][1];
  let i = 0;
  while (i < n - 1 && x > points[i + 1][0]) i++;
  const [ax, ay, ahx, ahy] = points[i];
  const [bx, by, bhx, bhy] = points[i + 1];
  // Control points from the handles: each point's handle defines the arm
  // pointing towards its neighbour (mirrored arm points away).
  const c1x = ax + (ahx || (bx - ax) / 3), c1y = ay + (ahy || (by - ay) / 3);
  const c2x = bx - (bhx || (bx - ax) / 3), c2y = by - (bhy || (by - ay) / 3);
  // Solve t for x on the cubic (numeric: few Newton steps).
  let t = (x - ax) / ((bx - ax) || 1e-6);
  for (let k = 0; k < 6; k++) {
    const dx = 3 * (c1x - ax) * (1 - t) * (1 - t) + 6 * (c2x - c1x) * (1 - t) * t + 3 * (bx - c2x) * t * t;
    if (Math.abs(dx) < 1e-6) break;
    const ex = ax + 3 * (c1x - ax) * (1 - t) * (1 - t) * t + 3 * (c2x - c1x) * (1 - t) * t * t + (bx - c2x) * t * t * t - x;
    t -= ex / dx;
    if (t < 0) t = 0; else if (t > 1) t = 1;
  }
  const mt = 1 - t;
  const y = mt * mt * mt * ay + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * by;
  return y;
}

// Auto handles for a fresh point on a segment (smooth tangency).
function autoHandle(points, i) {
  const n = points.length;
  const prev = points[i - 1], next = points[i + 1];
  if (!prev || !next) return [0, 0];
  const dx = (next[0] - prev[0]) / 6, dy = (next[1] - prev[1]) / 6;
  return [dx, dy];
}

export function withAutoHandles(points) {
  // Fill in missing handles with Catmull-Rom style tangents.
  return points.map((p, i) => {
    if (p.length >= 4 && (p[2] || p[3])) return p;
    const [hx, hy] = autoHandle(points, i);
    return [p[0], p[1], hx, hy];
  });
}

// Export the edited nodes to the app's serializable format: plain [x, y]
// points for `nodes` (handles re-created by auto-tangent) and a densely
// sampled polyline for libmypaint `curves`.
export function bezToNodes(points) {
  const pts = withAutoHandles(points);
  return pts.map((p) => [p[0], p[1]]);
}

export function createCurve(getPoints, setPoints) {
  const canvas = document.createElement('canvas');
  canvas.className = 'mini-curve';
  canvas.width = canvas.height = 160;
  const S = 160;
  const px = (p) => [p[0] * S, S - p[1] * S];
  const handleOf = (p) => [p[0] + (p[2] || 0), p[1] + (p[3] || 0)];

  const draw = (points = getPoints()) => {
    const c = canvas.getContext('2d'), css = getComputedStyle(document.documentElement);
    const v = (n, f) => css.getPropertyValue(n).trim() || f;
    c.fillStyle = v('--win-bg', '#333'); c.fillRect(0, 0, S, S);
    c.strokeStyle = v('--win-border', '#5a5a5a'); c.lineWidth = 1;
    for (let i = 1; i < 4; i++) { c.strokeRect(i * 40, 0, 0.01, S); c.strokeRect(0, i * 40, S, 0.01); }
    // handles (control hull)
    points.forEach((p) => {
      const [x, y] = px(p);
      const h = handleOf(p);
      const [hxp, hyp] = px(h);
      c.strokeStyle = 'rgba(241, 91, 133, 0.55)';
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, y); c.lineTo(hxp, hyp); c.stroke();
      c.fillStyle = '#ffffff';
      c.beginPath(); c.arc(hxp, hyp, 3.5, 0, Math.PI * 2); c.fill();
    });
    // curve
    c.strokeStyle = '#0071BD'; c.lineWidth = 3; c.beginPath();
    for (let i = 0; i <= 80; i++) {
      const [ex, ey] = [i * 2, S - bezEval(withAutoHandles(points), i / 80) * S];
      c[i ? 'lineTo' : 'moveTo'](ex, ey);
    }
    c.stroke();
    // edit points
    c.fillStyle = '#F15B85';
    points.forEach((p) => {
      const [x, y] = px(p);
      c.fillRect(x - 5, y - 5, 10, 10);
    });
  };
  let drag = null;
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
  };
  canvas.onpointerdown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const [x, y] = at(e);
    const pts = withAutoHandles(getPoints().map((p) => [...p]));
    // handle hit first (they sit near their point)
    let hi = -1, hd = 0.06;
    pts.forEach((p, i) => {
      const h = handleOf(p);
      const d = Math.hypot(h[0] - x, h[1] - y);
      if (d < hd) { hd = d; hi = i; }
    });
    if (hi >= 0) {
      drag = { i: hi, pts, handle: true };
      canvas.setPointerCapture(e.pointerId);
      draw(pts);
      return;
    }
    let i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.09);
    if (i < 0) {
      i = pts.findIndex((p) => p[0] > x);
      if (i < 1) return;
      pts.splice(i, 0, [x, y, 0, 0]);
      pts[i] = [x, y, ...autoHandle(pts, i)];
    }
    drag = { i, pts };
    canvas.setPointerCapture(e.pointerId);
    draw(pts);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const [x, y] = at(e), { i, pts, handle } = drag, last = pts.length - 1;
    if (handle) {
      // Move the hull point; the other arm mirrors it (C1).
      const p = pts[i];
      const dx = x - p[0], dy = y - p[1];
      pts[i] = [p[0], p[1], dx, dy];
    } else {
      drag.remove = i > 0 && i < last && (x < -0.15 || x > 1.15 || y < -0.15 || y > 1.15);
      const prevH = pts[i][2], prevHy = pts[i][3];
      const nx = i === 0 || i === last ? pts[i][0] : Math.max(pts[i - 1][0] + 0.01, Math.min(pts[i + 1][0] - 0.01, x));
      pts[i] = [nx, Math.max(0, Math.min(1, y)), prevH, prevHy];
    }
    draw(pts);
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    if (!drag) return;
    const { i, pts, remove } = drag;
    drag = null;
    if (remove) pts.splice(i, 1);
    setPoints(pts);
  };
  return { canvas, draw, bezEval, withAutoHandles };
}
