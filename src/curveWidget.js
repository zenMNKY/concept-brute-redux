import { accent } from './accent.js';
// CSP-style curve editor: drag the control points of the hull to shape the
// curve; tap the line to add, drag a middle point far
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
// CSP-style curve: a quadratic B-spline. The points are a control hull; the
// curve starts and ends on the outer points and touches the middle of every
// inner hull segment. Points are [x, y], sorted by x.
export function bezEval(points, x) {
  const n = points.length - 1;
  if (n < 1) return 0;
  if (x <= points[0][0]) return points[0][1];
  if (x >= points[n][0]) return points[n][1];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (n === 1) {
    const [a, b] = points;
    return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0] || 1e-6);
  }
  let i = 1;
  while (i < n - 1 && x > (points[i][0] + points[i + 1][0]) / 2) i++;
  const a = i === 1 ? points[0] : mid(points[i - 1], points[i]);
  const c = points[i];
  const b = i === n - 1 ? points[n] : mid(points[i], points[i + 1]);
  // x(t) rises steadily, so bisect for t.
  let lo = 0, hi = 1;
  for (let k = 0; k < 24; k++) {
    const t = (lo + hi) / 2, u = 1 - t;
    if (u * u * a[0] + 2 * u * t * c[0] + t * t * b[0] < x) lo = t; else hi = t;
  }
  const t = (lo + hi) / 2, u = 1 - t;
  return u * u * a[1] + 2 * u * t * c[1] + t * t * b[1];
}

// Points are a control hull, so there are no separate handles to fill in.
export function withAutoHandles(points) {
  return points.map((p) => [p[0], p[1]]);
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

  const draw = (points = getPoints()) => {
    const c = canvas.getContext('2d'), css = getComputedStyle(document.documentElement);
    const v = (n, f) => css.getPropertyValue(n).trim() || f;
    c.fillStyle = v('--win-bg', '#333'); c.fillRect(0, 0, S, S);
    c.strokeStyle = v('--win-border', '#5a5a5a'); c.lineWidth = 1;
    for (let i = 1; i < 4; i++) { c.strokeRect(i * 40, 0, 0.01, S); c.strokeRect(0, i * 40, S, 0.01); }
    // control hull
    c.strokeStyle = '#8f8fff';
    c.lineWidth = 1;
    c.beginPath();
    points.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](...px(p)));
    c.stroke();
    // curve
    c.strokeStyle = accent('#0071BD'); c.lineWidth = 3; c.beginPath();
    for (let i = 0; i <= 80; i++) {
      const [ex, ey] = [i * 2, S - bezEval(points, i / 80) * S];
      c[i ? 'lineTo' : 'moveTo'](ex, ey);
    }
    c.stroke();
    // edit points
    c.fillStyle = accent('#F15B85');
    points.forEach((p) => {
      const [x, y] = px(p);
      c.fillRect(x - 3, y - 3, 6, 6);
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
    let i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.09);
    if (i < 0) {
      i = pts.findIndex((p) => p[0] > x);
      if (i < 1) return;
      pts.splice(i, 0, [x, y]);
    }
    drag = { i, pts };
    canvas.setPointerCapture(e.pointerId);
    draw(pts);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const [x, y] = at(e), { i, pts } = drag, last = pts.length - 1;
      drag.remove = i > 0 && i < last && (x < -0.15 || x > 1.15 || y < -0.15 || y > 1.15);
      const nx = i === 0 || i === last ? pts[i][0] : Math.max(pts[i - 1][0] + 0.01, Math.min(pts[i + 1][0] - 0.01, x));
      pts[i] = [nx, Math.max(0, Math.min(1, y))];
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
