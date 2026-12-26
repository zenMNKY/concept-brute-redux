// Stored Real Paint slider settings. The sliders are switched off until the
// mixing itself is right; nothing reads these values while painting.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ---------------------------------------------------------------- settings
export const SENSORS = [
  ['pressure', 'Pressure'], ['speed', 'Speed'], ['drawingangle', 'Drawing angle'],
  ['declination', 'Tilt elevation'], ['ascension', 'Tilt direction'], ['xtilt', 'Tilt X'], ['ytilt', 'Tilt Y'],
  ['rotation', 'Rotation'], ['fade', 'Fade'], ['distance', 'Distance'], ['time', 'Time'],
  ['fuzzy', 'Random'], ['fuzzystroke', 'Random per stroke']
];
const dyn = () => ({ on: false, sensor: 'pressure', points: [[0, 0], [1, 1]] });
export const defaults = () => ({
  brightness: 0, wetness: 1, richness: 1, dirtiness: 0, cleanReload: true,
  depositLoaded: false, colourRate: 0, dynWetness: dyn(), dynRichness: dyn(), dynDirtiness: dyn()
});

const KEY = 'brute_real_paint_v1';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) {}
export function brushKey(app) {
  const tm = app?.tipManager;
  if (!tm) return 'default';
  if (tm.activeBrushKind === 'mypaint') return `myb:${tm.getActiveMyPaintBrush?.()?.id}`;
  return `tip:${tm.activeBankIndex}:${tm.activeGeneratedIndex}`;
}
export const settingsFor = (key) => ({ ...defaults(), ...(saved[key] || {}) });
// Textures were reordered: order[newIndex] = oldIndex.
export function remapTipSettings(order) {
  const next = { ...saved };
  order.forEach((old, i) => {
    Object.keys(next).filter((k) => k.startsWith(`tip:${i}:`)).forEach((k) => delete next[k]);
    Object.keys(saved).filter((k) => k.startsWith(`tip:${old}:`))
      .forEach((k) => { next[`tip:${i}:${k.split(':')[2]}`] = saved[k]; });
  });
  saved = next;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (_) {}
}
export function updateSettings(key, patch) {
  saved[key] = { ...settingsFor(key), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (_) {}
  return saved[key];
}

export function availability() {
  return { brightness: false, wetness: false, richness: false, dirtiness: false, cleanReload: false, depositLoaded: false, colourRate: false };
}

// ---------------------------------------------------------------- dynamics
// Natural cubic spline, straight line with two points (Reverie's evaluate()).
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

