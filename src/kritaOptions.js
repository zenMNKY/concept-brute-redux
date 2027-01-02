// Krita's per-dab options and sensors.
export const OPTIONS = ['Size', 'Opacity', 'Flow', 'Spacing', 'Ratio', 'Rotation', 'Scatter', 'Mirror', 'Softness', 'LightnessStrength', 'SmudgeRate', 'ColorRate', 'h', 's', 'v', 'TextureStrength'];
export const SENSORS = ['pressure', 'speed', 'drawingangle', 'distance', 'time', 'fuzzy', 'fuzzystroke', 'fade', 'xtilt', 'ytilt', 'declination', 'ascension'];

const clamp = (v) => Math.max(0, Math.min(1, v));
// Natural cubic spline through the points, as Krita draws its curves.
const cache = new WeakMap();
export function curveAt(pts, x) {
  const n = pts.length;
  if (n < 2) return pts[0]?.[1] ?? x;
  let y2 = cache.get(pts);
  if (!y2) {
    y2 = new Array(n).fill(0);
    const u = [0];
    for (let i = 1; i < n - 1; i++) {
      const s = (pts[i][0] - pts[i - 1][0]) / (pts[i + 1][0] - pts[i - 1][0] || 1);
      const q = s * y2[i - 1] + 2;
      y2[i] = (s - 1) / q;
      const d = (pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0] || 1) - (pts[i][1] - pts[i - 1][1]) / (pts[i][0] - pts[i - 1][0] || 1);
      u[i] = ((6 * d) / (pts[i + 1][0] - pts[i - 1][0] || 1) - s * u[i - 1]) / q;
    }
    for (let i = n - 2; i > 0; i--) y2[i] = y2[i] * y2[i + 1] + u[i];
    cache.set(pts, y2);
  }
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[n - 1][0]) return pts[n - 1][1];
  let i = 1;
  while (x > pts[i][0]) i++;
  const h = pts[i][0] - pts[i - 1][0] || 1e-6, a = (pts[i][0] - x) / h, b = 1 - a;
  return clamp(a * pts[i - 1][1] + b * pts[i][1] + (((a ** 3 - a) * y2[i - 1] + (b ** 3 - b) * y2[i]) * h * h) / 6);
}

// Combined sensor reading (0-1) of one option for this dab.
export function reading(o, sense) {
  if (!o?.on || !o.useCurve || !o.sensors.length) return 1;
  return o.sensors.reduce((m, s) => m * curveAt(s.curve, sense(s.id)), 1);
}
export const amount = (k, key, sense) => {
  const o = k.options?.[key];
  return o?.on ? o.value * reading(o, sense) : 1;
};
