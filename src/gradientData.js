// Gradient data shared by the editor, the brush stamp and the dab renderer.
export const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const sorted = (l) => [...l].sort((a, b) => a.p - b.p);
const mixValue = (a, b, t) => (typeof a === 'number' ? a + (b - a) * t : hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t)));

// Value at position x; each stop's m is where the half-way mix to the next one falls.
export function sample(list, x, smooth = 0) {
  const l = sorted(list);
  if (x <= l[0].p) return l[0].v;
  for (let i = 0; i < l.length - 1; i++) {
    const a = l[i], b = l[i + 1];
    if (x > b.p) continue;
    const raw = (x - a.p) / Math.max(1e-6, b.p - a.p);
    const t = raw + smooth * (raw * raw * (3 - 2 * raw) - raw);
    const m = a.m ?? 0.5;
    return mixValue(a.v, b.v, t < m ? (0.5 * t) / m : 0.5 + (0.5 * (t - m)) / (1 - m));
  }
  return l[l.length - 1].v;
}

// Adds the flat colors/stops lists the brush stamp draws from.
export function compile(g) {
  const at = new Set();
  for (const list of [g.c, g.a]) {
    const l = sorted(list);
    l.forEach((s, i) => {
      at.add(s.p);
      if (l[i + 1]) at.add(s.p + (l[i + 1].p - s.p) * (s.m ?? 0.5));
    });
  }
  const smooth = (g.smooth ?? 100) / 100;
  if (smooth) for (let i = 0; i <= 32; i++) at.add(i / 32);
  const stops = [...at].sort((a, b) => a - b);
  const colors = stops.map((p) => `rgba(${rgb(sample(g.c, p, smooth)).join(',')},${sample(g.a, p, smooth).toFixed(3)})`);
  return { ...g, stops, colors };
}

export function load(src) {
  if (src && src.c && src.a) return { ...JSON.parse(JSON.stringify(src)), type: src.type === 2 ? 2 : 1 };
  const cols = src?.colors?.length >= 2 ? src.colors : ['#000000', '#ffffff'];
  return {
    type: src?.type || 1,
    c: cols.map((v, i) => ({ p: src?.stops?.[i] ?? i / (cols.length - 1), v: String(v).startsWith('#') ? v : '#000000' })),
    a: [{ p: 0, v: 1 }, { p: 1, v: 1 }],
  };
}

export const gradientOn = (brush) => !!brush?.gradient && (brush.gradient.on ?? brush.gradient.type > 0);

// Which way the gradient points, in canvas degrees. libmypaint only knows the
// dab angle modulo 180, so the other half turn is kept on the brush.
export function gradientAngle(dabAngle, flip) {
  let m = ((dabAngle % 180) + 180) % 180;
  if (m < 0.5) m += 180;
  return m - 180 + (flip ? 180 : 0);
}

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const cache = new WeakMap();
// 256 linear-light RGBA samples.
export function gradientLut(gradient) {
  let lut = cache.get(gradient);
  if (lut) return lut;
  const g = load(gradient);
  const smooth = (g.smooth ?? 100) / 100;
  lut = new Float32Array(1024);
  for (let i = 0; i < 256; i++) {
    const col = rgb(sample(g.c, i / 255, smooth));
    for (let k = 0; k < 3; k++) lut[i * 4 + k] = lin(col[k] / 255);
    lut[i * 4 + 3] = sample(g.a, i / 255, smooth);
  }
  cache.set(gradient, lut);
  return lut;
}
