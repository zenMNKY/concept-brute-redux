// Small curve editor: drag a point, tap elsewhere to add one, drag a middle point out to remove it.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Natural cubic spline, straight line with two points .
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


export function createCurve(getPoints, setPoints) {
  const canvas = document.createElement('canvas');
  canvas.className = 'mini-curve';
  canvas.width = canvas.height = 160;
  const draw = (points = getPoints()) => {
    const c = canvas.getContext('2d'), css = getComputedStyle(document.documentElement);
    const v = (n, f) => css.getPropertyValue(n).trim() || f;
    c.fillStyle = v('--win-bg', '#333'); c.fillRect(0, 0, 160, 160);
    c.strokeStyle = v('--win-border', '#5a5a5a'); c.lineWidth = 1;
    for (let i = 1; i < 4; i++) { c.strokeRect(i * 40, 0, 0.01, 160); c.strokeRect(0, i * 40, 160, 0.01); }
    c.strokeStyle = '#0071BD'; c.lineWidth = 3; c.beginPath();
    for (let i = 0; i <= 80; i++) c[i ? 'lineTo' : 'moveTo'](i * 2, 160 - evalPoints(points, i / 80) * 160);
    c.stroke();
    c.fillStyle = '#F15B85';
    points.forEach((p) => c.fillRect(p[0] * 160 - 5, 160 - p[1] * 160 - 5, 10, 10));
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
    const pts = getPoints().map((p) => [...p]);
    let i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.12);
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
    pts[i] = [
      i === 0 || i === last ? pts[i][0] : Math.max(pts[i - 1][0] + 0.01, Math.min(pts[i + 1][0] - 0.01, x)),
      Math.max(0, Math.min(1, y))
    ];
    draw(drag.remove ? pts.filter((_, k) => k !== i) : pts);
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    if (!drag) return;
    const { i, pts, remove } = drag;
    drag = null;
    if (remove) pts.splice(i, 1);
    setPoints(pts);
  };
  return { canvas, draw };
}
