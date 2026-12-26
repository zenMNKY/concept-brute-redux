// Small curve editor: drag a point, tap elsewhere to add one, drag a middle point out to remove it.
import { evalPoints } from './realPaint.js';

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
