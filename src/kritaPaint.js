import { imagePixels } from './kritaStore.js';
import { amount, reading, curveAt } from './kritaOptions.js';
// Painter for the imported Krita engines, with lightness-map impasto.
import { tileApi, sampleMyPaintColor } from './myPaintWasm.js';
import { mixboxLerp01 } from './mixbox.js';

const clamp = (v) => Math.max(0, Math.min(1, v));
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const srgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export const tipPixels = (tip) => imagePixels(tip);

// Halved copies of an image, so big tips stay smooth when painted small.
const mips = new WeakMap();
function level(meta, want) {
  const px = imagePixels(meta);
  if (!px) return null;
  let list = mips.get(px);
  if (!list) mips.set(px, list = [{ w: meta.w, h: meta.h, px }]);
  let i = 0;
  while (Math.max(list[i].w, list[i].h) > want * 2 && list[i].w > 1 && list[i].h > 1) {
    if (!list[i + 1]) {
      const src = list[i], w = src.w >> 1, h = src.h >> 1, n = meta.n, out = new Uint8Array(w * h * n);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const q = (y * 2 * src.w + x * 2) * n, down = src.w * n;
        for (let c = 0; c < n; c++) out[(y * w + x) * n + c] = (src.px[q + c] + src.px[q + n + c] + src.px[q + down + c] + src.px[q + down + n + c]) >> 2;
      }
      list.push({ w, h, px: out });
    }
    i++;
  }
  return list[i];
}
// How the dual brush and texture combine with the dab's alpha.
function combine(op, a, m) {
  if (op === 'darken') return Math.min(a, m);
  if (op === 'subtract') return clamp(a - (1 - m));
  if (op === 'burn') return m ? clamp(1 - (1 - a) / m) : 0;
  if (op === 'dodge') return m < 1 ? clamp(a / (1 - m)) : a ? 1 : 0;
  if (op === 'linear_burn') return clamp(a + m - 1);
  if (op === 'linear_dodge') return a ? clamp(a + m) : 0;
  if (op === 'overlay') return clamp(a < 0.5 ? 2 * a * m : 1 - 2 * (1 - a) * (1 - m));
  return a * m;
}
function hsvShift(rgb, dh, ds, dv) {
  const max = Math.max(...rgb), c = max - Math.min(...rgb), [r, g, b] = rgb;
  let h = !c ? 0 : max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  h = (h + dh / 60 + 6) % 6;
  const sat = clamp((max ? c / max : 0) + ds), val = clamp(max + dv);
  return [5, 3, 1].map((n) => { const q = (n + h) % 6; return val - val * sat * Math.max(0, Math.min(q, 4 - q, 1)); });
}

// Visits every layer pixel in a box and composites what shade() returns.
function raster(engine, x0w, y0w, x1w, y1w, o, shade) {
  const layer = engine.activeLayer, { TILE, getTile, chunkOrigin, spectralSource, paintNormal } = tileApi;
  const scale = engine.isStatic ? engine.dpiScale || 1 : 1;
  const cs = engine.chunkSize;
  if (typeof engine._getChunk === 'function' && cs && !engine.isStatic) {
    for (let cx = Math.floor(x0w / cs); cx <= Math.min(Math.floor(x1w / cs), Math.floor(x0w / cs) + 7); cx++) {
      for (let cy = Math.floor(y0w / cs); cy <= Math.min(Math.floor(y1w / cs), Math.floor(y0w / cs) + 7); cy++) engine._getChunk(cx, cy);
    }
  }
  const physical = engine.physicalColorMix !== false && !o.erase;
  let last = null;
  for (const [id, chunk] of engine.chunks) {
    const org = chunkOrigin(engine, chunk);
    const lx = Math.max(0, Math.floor((x0w - org.x) * scale)), hx = Math.min(chunk.width, Math.ceil((x1w - org.x) * scale) + 1);
    const ly = Math.max(0, Math.floor((y0w - org.y) * scale)), hy = Math.min(chunk.height, Math.ceil((y1w - org.y) * scale) + 1);
    if (hx <= lx || hy <= ly) continue;
    for (let ty = (ly / TILE) | 0; ty <= ((hy - 1) / TILE) | 0; ty++) {
      for (let tx = (lx / TILE) | 0; tx <= ((hx - 1) / TILE) | 0; tx++) {
        const t = getTile(id, chunk, layer, tx, ty);
        if (!t) continue;
        const f = t.f;
        const ax = Math.max(0, lx - t.x), bx = Math.min(t.w, hx - t.x), ay = Math.max(0, ly - t.y), by = Math.min(t.h, hy - t.y);
        if (bx <= ax || by <= ay) continue;
        for (let py = ay; py < by; py++) {
          for (let px = ax; px < bx; px++) {
            const hit = shade(org.x + (t.x + px + 0.5) / scale, org.y + (t.y + py + 0.5) / scale);
            if (!hit) continue;
            const i = (py * t.w + px) * 4;
            let a = hit[0];
            const col = hit[1];
            if (o.lockAlpha) a *= f[i + 3];
            if (a <= 0.002) continue;
            if (o.erase) { for (let k = 0; k < 4; k++) f[i + k] *= 1 - a; continue; }
            const keep = f[i + 3];
            if (physical) {
              if (col !== last) { spectralSource(col[0], col[1], col[2]); last = col; }
              paintNormal(f, i, a, 1, col[0], col[1], col[2]);
            } else {
              for (let k = 0; k < 3; k++) f[i + k] = col[k] * a + (1 - a) * f[i + k];
              f[i + 3] = a + (1 - a) * f[i + 3];
            }
            if (o.lockAlpha) f[i + 3] = keep;
          }
        }
        if (ax < t.x0) t.x0 = ax;
        if (ay < t.y0) t.y0 = ay;
        if (bx > t.x1) t.x1 = bx;
        if (by > t.y1) t.y1 = by;
      }
    }
  }
}

// The colour for each of 32 tip lightness levels (Krita's Lightness Map).
function ramp(k, paint, strength) {
  return Array.from({ length: 32 }, (_, i) => {
    let l = i / 31;
    const n = Math.max(0.01, Math.min(0.99, k.neutral));
    l = l < n ? (0.5 * l) / n : 0.5 + (0.5 * (l - n)) / (1 - n);
    l = clamp(0.5 + ((l - 0.5) * (1 + k.contrast) + k.brightness) * strength);
    return paint.map((c) => lin(l < 0.5 ? c * 2 * l : c + (1 - c) * (2 * l - 1)));
  });
}

function dab(engine, k, x, y, d, q, paint, o) {
  const r = d / 2, cos = Math.cos(q.rad), sin = Math.sin(q.rad);
  const tip = k.tip && level(k.tip, d);
  if (k.tip && !tip) return; // still loading
  const big = tip ? Math.max(tip.w, tip.h) : 1;
  const colours = k.mode === 'lightness' ? ramp(k, paint, q.strength) : [paint.map(lin)];
  const tex = k.texture?.on && level(k.texture.image, Infinity);
  const two = k.dual, d2 = two ? Math.max(1, d * two.size) : 0;
  const tip2 = two?.tip && level(two.tip, d2);
  const hit = [0, null];
  const R = r * 1.42;
  const soft = (hardness, u, v, rad) => { const e = Math.sqrt(u * u + v * v); return e >= 1 ? 0 : clamp((1 - e) / Math.max(1 - hardness, 1 / rad)); };
  raster(engine, x - R, y - R, x + R, y + R, o, (wx, wy) => {
    let u = ((wx - x) * cos + (wy - y) * sin) / r;
    let v = ((wy - y) * cos - (wx - x) * sin) / (r * q.ratio);
    if (q.flipX) u = -u;
    if (q.flipY) v = -v;
    let a;
    if (!tip) {
      a = soft(q.hardness, u, v, r);
      hit[1] = colours[0];
    } else {
      const sx = Math.floor((u * big + tip.w) / 2), sy = Math.floor((v * big + tip.h) / 2);
      if (sx < 0 || sy < 0 || sx >= tip.w || sy >= tip.h) return null;
      const n = k.tip.n, px = tip.px, i = (sy * tip.w + sx) * n;
      const grey = n === 2 ? px[i] : (px[i] + px[i + 1] + px[i + 2]) / 3;
      a = px[i + n - 1] / 255;
      // A mask tip with no transparency paints where it is dark.
      if (k.mode === 'mask' && a === 1) a = 1 - grey / 255;
      if (k.mode === 'image') hit[1] = [0, 1, 2].map((j) => lin(px[n === 2 ? i : i + j] / 255));
      else hit[1] = colours.length > 1 ? colours[Math.round((grey / 255) * 31)] : colours[0];
    }
    if (!a) return null;
    if (two) {
      // The second brush repeats across the dab at its own size.
      const step = Math.max(1, d2), mx = ((((wx % step) + step) % step) / step) * 2 - 1, my = ((((wy % step) + step) % step) / step) * 2 - 1;
      let m;
      if (tip2) {
        const p = (Math.floor(((my + 1) / 2) * tip2.h) * tip2.w + Math.floor(((mx + 1) / 2) * tip2.w)) * two.tip.n;
        const al = tip2.px[p + two.tip.n - 1] / 255;
        m = al === 1 ? 1 - tip2.px[p] / 255 : al;
      } else m = soft(two.hardness, mx, my, step / 2);
      a = combine(two.op, a, m);
    }
    if (tex) {
      const t = k.texture, sc = t.scale || 1;
      const tx = ((Math.floor(wx / sc) % tex.w) + tex.w) % tex.w, ty = ((Math.floor(wy / sc) % tex.h) + tex.h) % tex.h;
      let m = tex.px[(ty * tex.w + tx) * t.image.n] / 255;
      if (t.invert) m = 1 - m;
      if (t.mode === 'lightness') hit[1] = hit[1].map((c) => clamp(c * (1 + (m - 0.5) * q.texture)));
      else a = combine(t.mode, a, 1 - (1 - m) * q.texture);
    }
    hit[0] = q.alpha * a;
    return hit;
  });
}

function line(engine, a, b, width, alpha, paint, o) {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1, w = Math.max(0.6, width / 2);
  const hit = [alpha, paint.map(lin)];
  raster(engine, Math.min(a.x, b.x) - w, Math.min(a.y, b.y) - w, Math.max(a.x, b.x) + w, Math.max(a.y, b.y) + w, o, (x, y) => {
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / len2);
    return (x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2 <= w * w ? hit : null;
  });
}

function triangle(engine, a, b, c, alpha, paint, o) {
  const side = (p, q, x, y) => (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
  const hit = [alpha, paint.map(lin)];
  raster(engine, Math.min(a.x, b.x, c.x), Math.min(a.y, b.y, c.y), Math.max(a.x, b.x, c.x), Math.max(a.y, b.y, c.y), o, (x, y) => {
    const s = side(a, b, x, y), t = side(b, c, x, y), u = side(c, a, x, y);
    return (s >= 0 && t >= 0 && u >= 0) || (s < 0 && t < 0 && u < 0) ? hit : null;
  });
}

let stroke = null;
export function paintKritaStroke(engine, brush, from, to, o) {
  if (!engine.activeLayer) return;
  const k = brush.krita;
  const hex = engine.brush?.color || '#000000';
  const base = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  if (o.start || !stroke) stroke = { left: 0, first: { ...from }, points: [], carried: null, length: 0, time: 0, count: 0, seed: Math.random() };
  const size = o.size > 0 ? o.size : 2 * Math.exp(brush.settings.radius_logarithmic.value);
  const flow = o.strength ?? 1;
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const heading = Math.atan2(to.y - from.y, to.x - from.x);
  const tx = (o.tilt?.x || 0) / 90, ty = (o.tilt?.y || 0) / 90;
  const speed = clamp(dist / Math.max(0.001, o.dt || 0.016) / 3000);
  const senseAt = (p, at) => (id) => {
    if (id === 'pressure') return p;
    if (id === 'speed') return speed;
    if (id === 'drawingangle') return (heading / (2 * Math.PI) + 1) % 1;
    if (id === 'distance') return ((stroke.length + at) % 500) / 500;
    if (id === 'time') return clamp(stroke.time / 3);
    if (id === 'fuzzy') return Math.random();
    if (id === 'fuzzystroke') return stroke.seed;
    if (id === 'fade') return clamp(stroke.count / 1000);
    if (id === 'xtilt') return (tx + 1) / 2;
    if (id === 'ytilt') return (ty + 1) / 2;
    if (id === 'declination') return clamp(1 - Math.hypot(tx, ty));
    if (id === 'ascension') return (Math.atan2(ty, tx) / (2 * Math.PI) + 1) % 1;
    return 1;
  };
  // The app's pen-pressure buttons switch size, opacity and flow off or on.
  const value = (key, sense, p) => {
    const t = brush.penToggles?.[key.toLowerCase()];
    const opt = k.options?.[key];
    if (t === false) return opt?.on ? opt.value : 1;
    if (t === true && !opt?.on) return p;
    return amount(k, key, sense);
  };

  if (k.engine === 'sketch' || k.engine === 'experimental') {
    const p = o.pressure, sense = senseAt(p, 0), alpha = clamp(k.opacity * k.flow * flow * value('Opacity', sense, p));
    if (k.engine === 'experimental') triangle(engine, stroke.first, from, to, alpha, base, o);
    else if (dist >= 2 || o.start) {
      line(engine, from, to, k.line, alpha, base, o);
      const reach = size * value('Size', sense, p);
      stroke.points.forEach((q, i) => {
        if (i % 2 === 0 && Math.hypot(q.x - to.x, q.y - to.y) < reach && Math.random() < k.density) line(engine, to, q, k.line, alpha * 0.5, base, o);
      });
      stroke.points.push({ ...to });
      if (stroke.points.length > 120) stroke.points.shift();
    }
  } else {
    let at = o.start ? 0 : stroke.left;
    let guard = 400;
    const opt = (key) => k.options?.[key];
    while (at <= dist && guard--) {
      const t = dist ? at / dist : 0;
      const p = o.fromPressure + (o.pressure - o.fromPressure) * t;
      const sense = senseAt(p, at);
      let x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t;
      const d = Math.max(1, size * value('Size', sense, p));
      if (opt('Scatter')?.on) {
        const spread = d * opt('Scatter').value * reading(opt('Scatter'), sense);
        if (k.scatterX !== false) x += (Math.random() * 2 - 1) * spread;
        if (k.scatterY !== false) y += (Math.random() * 2 - 1) * spread;
      }
      let angle = (k.angle * Math.PI) / 180;
      const turn = opt('Rotation');
      if (turn?.on) {
        for (const s of turn.sensors) {
          if (s.id === 'drawingangle') angle += heading;
          else angle += (curveAt(s.curve, sense(s.id)) - (/fuzzy/.test(s.id) ? 0.5 : 0)) * 2 * Math.PI * turn.value;
        }
      }
      const shift = (key) => (opt(key)?.on ? (reading(opt(key), sense) * 2 - 1) * opt(key).value : 0);
      let paint = base;
      if (opt('h')?.on || opt('s')?.on || opt('v')?.on) paint = hsvShift(base, shift('h') * 180, shift('s'), shift('v'));
      const flip = opt('Mirror')?.on && reading(opt('Mirror'), sense) > 0.5;
      const q = {
        alpha: clamp(k.opacity * value('Opacity', sense, p) * k.flow * flow * value('Flow', sense, p)),
        rad: angle,
        ratio: Math.max(0.05, (k.ratio || 1) * amount(k, 'Ratio', sense)),
        hardness: clamp(k.hardness * amount(k, 'Softness', sense)),
        strength: k.strength * amount(k, 'LightnessStrength', sense),
        texture: clamp((k.texture?.strength ?? 1) * amount(k, 'TextureStrength', sense)),
        flipX: flip && k.mirrorH,
        flipY: flip && k.mirrorV,
      };
      if (k.engine === 'smudge') {
        const rate = clamp(k.smudge * amount(k, 'SmudgeRate', sense)), colour = clamp(k.colorRate * amount(k, 'ColorRate', sense));
        const s = sampleMyPaintColor(engine, x, y, d / 4);
        const found = s ? s.slice(0, 3).map(srgb) : null;
        const mix = (a, b, w) => (engine.physicalColorMix !== false
          ? [...mixboxLerp01(...a, ...b, w, new Float64Array(3))]
          : a.map((v, i) => v + (b[i] - v) * w));
        // Carry what was picked up, then add some of the brush colour.
        if (found) stroke.carried = stroke.carried ? mix(found, stroke.carried, rate) : found;
        paint = stroke.carried ? mix(stroke.carried, paint, colour) : paint;
        q.alpha *= found ? s[3] + (1 - s[3]) * colour : colour;
      }
      dab(engine, k, x, y, d, q, paint, o);
      stroke.count++;
      at += Math.max(1, d * k.spacing * amount(k, 'Spacing', sense));
    }
    stroke.left = at - dist;
  }
  stroke.length += dist;
  stroke.time += o.dt || 0.016;
  tileApi.flushTiles(engine);
}
