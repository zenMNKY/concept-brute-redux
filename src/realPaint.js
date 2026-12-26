// SPDX-License-Identifier: GPL-3.0-only
// Real Paint. Pigment model ported from Ink Studio (natural_paint/pigment.rs),
// Copyright (C) 2026 Sora, GPL-3.0, https://github.com/praisesora/inkstudio,
// via Reverie Paint (native/pigment, GPL-3.0). Brightness, dynamics and the
// dirty brush follow Reverie Paint's pigment_hook.cpp and PigmentMixing.kt.
import { TOOLS } from './constants.js';
import { gpuBrush, resetRealPaintGpu } from './realPaintGpu.js';
import { backupChunkRect } from './engine/backupPool.js';
import { hasActivePaintMask, applySelectionMaskToCtx } from './tools/selection.js';

// ------------------------------------------------------------------ mixing
const BANDS = 8, K1 = 0.0052, K2 = 0.38, FLOOR_R = 0.0004, SPAN_R = 0.999 - FLOOR_R;
const W_R = [0, 0, 0, 0, 0, 0.34, 0.48, 0.18];
const W_G = [0, 0, 0.06, 0.56, 0.38, 0, 0, 0];
const W_B = [0.26, 0.66, 0.08, 0, 0, 0, 0, 0];
const B_R = [0.24, 0.014, 0.001, 0.001, 0.13, 0.96, 1, 1];
const B_G = [0.001, 0.001, 0.08, 0.995, 1, 0.65, 0.015, 0.001];
const B_B = [1, 1, 0.96, 0.52, 0.028, 0.001, 0.001, 0.06];
const B_C = [0.85, 0.995, 1, 0.995, 0.62, 0.002, 0.001, 0.001];
const B_M = [1, 0.995, 0.08, 0.001, 0.003, 0.85, 1, 1];
const B_Y = [0.004, 0.004, 0.02, 0.98, 1, 1, 1, 1];
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const toSrgb = (c) => { const v = clamp01(c); return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
const toInternal = (rm) => { const x = rm > K1 ? (rm - K1) / (1 - K1) : 0; return FLOOR_R + (x / ((1 - K2) + K2 * x)) * SPAN_R; };
const toMeasured = (ri) => { const r = clamp01((ri - FLOOR_R) / SPAN_R); return K1 + (1 - K1) * (((1 - K2) * r) / Math.max(1 - K2 * r, 1e-5)); };
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

const states = new Map();
function encode(sr, sg, sb) {
  const key = ((sr * 1023 + 0.5) | 0) * 1048576 + ((sg * 1023 + 0.5) | 0) * 1024 + ((sb * 1023 + 0.5) | 0);
  let st = states.get(key);
  if (st) return st;
  const lr = toLin(sr), lg = toLin(sg), lb = toLin(sb);
  const rr = toInternal(lr), gg = toInternal(lg), bb = toInternal(lb);
  const scatter = 0.12 + 0.12 * Math.sqrt(clamp01(luma(lr, lg, lb))) +
    0.66 * Math.cbrt(clamp01(Math.max(lr, lg, lb))) + 0.18 * Math.sqrt(clamp01(Math.min(lr, lg, lb)));
  let w, c, p, sec, pri;
  if (rr <= gg && rr <= bb) {
    w = rr; sec = B_C;
    if (gg <= bb) { c = gg - rr; p = bb - gg; pri = B_B; } else { c = bb - rr; p = gg - bb; pri = B_G; }
  } else if (gg <= rr && gg <= bb) {
    w = gg; sec = B_M;
    if (rr <= bb) { c = rr - gg; p = bb - rr; pri = B_B; } else { c = bb - gg; p = rr - bb; pri = B_R; }
  } else {
    w = bb; sec = B_Y;
    if (rr <= gg) { c = rr - bb; p = gg - rr; pri = B_G; } else { c = gg - bb; p = rr - gg; pri = B_R; }
  }
  const u = new Float64Array(BANDS);
  let br = 0, bg = 0, bl = 0;
  for (let i = 0; i < BANDS; i++) {
    const rc = Math.min(0.9995, Math.max(FLOOR_R, w + c * sec[i] + p * pri[i]));
    const rm = toMeasured(rc);
    br += rm * W_R[i]; bg += rm * W_G[i]; bl += rm * W_B[i];
    u[i] = scatter * Math.cbrt(((1 - rc) * (1 - rc)) / (2 * rc));
  }
  st = { u, s: scatter, rr: lr - br, rg: lg - bg, rb: lb - bl };
  if (states.size > 8192) states.clear();
  states.set(key, st);
  return st;
}

// Ink Studio mix of two sRGB colours (0..1 arrays). strength 1 = full pigment.
export function inkMix(da, sa, t, strength = 1) {
  const a = encode(da[0], da[1], da[2]), b = encode(sa[0], sa[1], sa[2]);
  const wa = 1 - t, inv = 1 / Math.max(a.s * wa + b.s * t, 1e-6);
  let r = 0, g = 0, bl = 0;
  for (let i = 0; i < BANDS; i++) {
    const u = Math.max((a.u[i] * wa + b.u[i] * t) * inv, 0);
    const k = u * u * u;
    const rm = toMeasured(1 / (1 + k + Math.sqrt(k * k + 2 * k)));
    r += rm * W_R[i]; g += rm * W_G[i]; bl += rm * W_B[i];
  }
  const out = [toSrgb(r + a.rr * wa + b.rr * t), toSrgb(g + a.rg * wa + b.rg * t), toSrgb(bl + a.rb * wa + b.rb * t)];
  if (strength < 0.995) {
    for (let k = 0; k < 3; k++) {
      const lin = da[k] + (sa[k] - da[k]) * t;
      out[k] = clamp01(lin + (out[k] - lin) * Math.max(0, strength));
    }
  }
  return out;
}

// Reverie's Brightness: move the mix towards the average luminance of its two colours.
export const BRIGHTNESS_LEVELS = [0, 0.05, 0.10, 0.18, 0.25];
function brighten(rgb, d, s, t, k) {
  const lin = rgb.map(toLin);
  const target = (1 - t) * luma(...d.map(toLin)) + t * luma(...s.map(toLin));
  const current = luma(...lin);
  if (current > 1e-6) {
    const gain = Math.min(2, Math.max(1, (current + k * (target - current)) / current));
    for (let c = 0; c < 3; c++) lin[c] *= gain;
    const grey = luma(...lin);
    for (let c = 0; c < 3; c++) lin[c] += (grey - lin[c]) * 0.10 * k;
  }
  return lin.map(toSrgb);
}

// Cached per-pixel mix. The pigment result is stored as its difference from a
// plain blend of 6-bit colours, so the exact pixel values are not rounded off.
const deltas = new Map();
let deltaParams = '';
const q6 = (v) => (v * 63 + 0.5) | 0;
export function makeMixer(p) {
  const params = `${p.strength.toFixed(2)}|${p.brightness}`;
  if (params !== deltaParams || deltas.size > 150000) { deltas.clear(); deltaParams = params; }
  const out = [0, 0, 0];
  // d, s: sRGB 0..1; t: amount of s. brushPaint: apply Wetness. Returns a shared array.
  return (d, s, t, brushPaint = true) => {
    if (brushPaint && p.wetness < 1) { const w = p.wetness * p.wetness * t; t = w / (w + (1 - t) || 1); }
    const tq = Math.max(1, Math.min(31, Math.round(t * 32)));
    const d0 = q6(d[0]), d1 = q6(d[1]), d2 = q6(d[2]), s0 = q6(s[0]), s1 = q6(s[1]), s2 = q6(s[2]);
    const key = (((d0 * 4096 + d1 * 64 + d2) * 262144) + (s0 * 4096 + s1 * 64 + s2)) * 32 + tq;
    let dl = deltas.get(key);
    if (!dl) {
      const dq = [d0 / 63, d1 / 63, d2 / 63], sq = [s0 / 63, s1 / 63, s2 / 63], tt = tq / 32;
      let m = inkMix(dq, sq, tt, p.strength);
      if (p.brightness > 0) m = brighten(m, dq, sq, tt, p.brightness);
      dl = [0, 1, 2].map((k) => m[k] - (dq[k] + (sq[k] - dq[k]) * tt));
      deltas.set(key, dl);
    }
    const fade = t >= 1 ? 0 : Math.min(1, t * 32, (1 - t) * 32);
    for (let k = 0; k < 3; k++) out[k] = clamp01(d[k] + (s[k] - d[k]) * t + dl[k] * fade);
    return out;
  };
}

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

// Which controls can act with the current tool and brush.
export function availability(app) {
  const s = settingsFor(brushKey(app));
  const none = { brightness: false, wetness: false, richness: false, dirtiness: false, cleanReload: false, depositLoaded: false, colourRate: false };
  const engine = app?.engine;
  if (!engine?.realPaint) return none;
  const all = { ...none, brightness: true, wetness: true, richness: true, dirtiness: true, cleanReload: true, depositLoaded: s.dynDirtiness.on };
  const myb = app.tipManager?.activeBrushKind === 'mypaint' ? app.tipManager.getActiveMyPaintBrush?.() : null;
  if (myb) {
    const smudges = (myb.settings?.smudge?.value || 0) > 0 || Object.keys(myb.settings?.smudge?.curves || {}).length > 0;
    return { ...all, colourRate: smudges };
  }
  if (engine.brush.type === TOOLS.BRUSH) return all;
  if (engine.brush.type === TOOLS.SMUDGE) {
    // Without a colour rate the smudge adds no paint for these to act on.
    const paints = s.colourRate > 0;
    return {
      ...all, colourRate: true, wetness: paints, dirtiness: paints, cleanReload: paints,
      depositLoaded: paints && s.dynDirtiness.on
    };
  }
  return none;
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

const pen = { pressure: 0.5, tiltX: 0, tiltY: 0, twist: 0 };
if (typeof window !== 'undefined') {
  const track = (e) => {
    const isPen = e.pointerType === 'pen';
    pen.pressure = isPen ? e.pressure : 1;
    pen.tiltX = isPen ? e.tiltX || 0 : 0;
    pen.tiltY = isPen ? e.tiltY || 0 : 0;
    pen.twist = isPen ? e.twist || 0 : 0;
  };
  window.addEventListener('pointerdown', track, true);
  window.addEventListener('pointermove', track, true);
}

// ------------------------------------------------------------ stroke state
const WMAX = 0.8, PICK_BLEND = 0.35;
const stroke = { key: null, start: 0, prev: null, distance: 0, speed: 0, angle: 0, random: 0.5 };
const dirt = { base: null, pick: null, w: 0, last: null };

export function strokeStart(app) {
  resetRealPaintGpu();
  const key = brushKey(app);
  if (key !== stroke.key) dirt.last = null; // a different brush starts clean
  Object.assign(stroke, { key, start: performance.now(), prev: null, distance: 0, speed: 0, angle: 0, random: Math.random() });
  dirt.pick = null;
  dirt.w = 0;
  const clean = settingsFor(key).cleanReload;
  dirt.base = clean ? null : dirt.last;
  if (clean) dirt.last = null;
}

function sample(x, y) {
  const now = performance.now();
  if (stroke.prev) {
    const dx = x - stroke.prev.x, dy = y - stroke.prev.y, step = Math.hypot(dx, dy);
    if (step > 0.01) {
      stroke.distance += step;
      stroke.speed = step / Math.max(0.5, now - stroke.prev.t);
      stroke.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      stroke.prev = { x, y, t: now };
    }
  } else stroke.prev = { x, y, t: now };
}

function sensorValue(id) {
  const { tiltX, tiltY } = pen;
  switch (id) {
    case 'pressure': return pen.pressure;
    case 'speed': return stroke.speed / 30;
    case 'drawingangle': return ((stroke.angle % 360) + 360) % 360 / 360;
    case 'declination': return 1 - Math.hypot(tiltX, tiltY) / 60;
    case 'ascension': return (Math.atan2(tiltY, tiltX) + Math.PI) / (2 * Math.PI);
    case 'xtilt': return Math.max(-1, Math.min(1, tiltX / 60)) * 0.5 + 0.5;
    case 'ytilt': return Math.max(-1, Math.min(1, tiltY / 60)) * 0.5 + 0.5;
    case 'rotation': return pen.twist / 360;
    case 'fade': return stroke.distance / 1000;
    case 'distance': return stroke.distance / 3000;
    case 'time': return (performance.now() - stroke.start) / 3000;
    case 'fuzzy': return Math.random();
    case 'fuzzystroke': return stroke.random;
    default: return 1;
  }
}

// The effective settings at this point of the stroke (pen dynamics applied).
export function current(app, x, y) {
  sample(x, y);
  const s = settingsFor(stroke.key || brushKey(app));
  const f = (d) => (d.on ? evalPoints(d.points, clamp01(sensorValue(d.sensor))) : 1);
  const dirtFactor = f(s.dynDirtiness);
  return {
    brightness: BRIGHTNESS_LEVELS[s.brightness] || 0,
    wetness: Math.max(0.05, s.wetness * f(s.dynWetness)),
    strength: 0.35 + 0.65 * clamp01(s.richness * f(s.dynRichness)),
    amount: s.dirtiness * dirtFactor,
    deposit: s.depositLoaded && s.dynDirtiness.on ? dirtFactor : 0,
    colourRate: s.colourRate
  };
}

// Dirty Brush: returns the colour this dab is painted with, then picks up the
// colour under it (which only changes the dabs that follow).
export function loadColour(main, under, p, rate = 1) {
  if (p.amount <= 0 && !dirt.base) return main;
  const base = dirt.base || main;
  const loaded = () => (!dirt.pick || dirt.w <= 0 ? base : inkMix(base, dirt.pick, dirt.w, p.strength));
  let load = loaded();
  if (p.deposit > 0 && dirt.pick && dirt.w > 0) load = inkMix(load, base, Math.min(1, p.deposit), p.strength);
  if (p.amount > 0 && under) {
    dirt.pick = dirt.pick ? inkMix(dirt.pick, under, PICK_BLEND * rate, p.strength) : under;
    dirt.w += (WMAX - dirt.w) * 0.2 * Math.min(1, p.amount) * rate;
  }
  dirt.last = loaded();
  return load;
}

// --------------------------------------------------------------- rendering
export function hexRgb(hex) {
  const n = parseInt(String(hex || '#000000').replace('#', ''), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function averageOf(data) {
  let r = 0, g = 0, b = 0, a = 0;
  const step = Math.max(1, (data.length / 4 / 64) | 0) * 4;
  for (let i = 0; i < data.length; i += step) {
    const al = data[i + 3] / 255;
    r += (data[i] / 255) * al; g += (data[i + 1] / 255) * al; b += (data[i + 2] / 255) * al; a += al;
  }
  return a > 0 ? [r / a, g / a, b / a] : null;
}

// Composite src pixels over dst pixels (both ImageData.data) with pigment mixing.
function blend(dst, src, opacity, mix, colour, lockAlpha, brushPaint) {
  const d = [0, 0, 0], s = [0, 0, 0];
  for (let i = 0; i < dst.length; i += 4) {
    const a = (src[i + 3] / 255) * opacity;
    if (a <= 0) continue;
    const da = dst[i + 3] / 255;
    if (lockAlpha && da <= 0) continue;
    const outA = lockAlpha ? da : a + da * (1 - a);
    const t = lockAlpha ? a : a / outA;
    for (let k = 0; k < 3; k++) {
      d[k] = dst[i + k] / 255;
      s[k] = colour ? colour[k] : src[i + k] / 255;
    }
    // Nearly transparent canvas fades to a plain blend (Reverie's alpha fade).
    const x = da * 8 - 3, keep = clamp01(0.5 + x / (1 + Math.abs(x) * 1.65));
    const m = da > 0.004 && t < 0.999 ? mix(d, s, t, brushPaint) : null;
    for (let k = 0; k < 3; k++) {
      const plain = da > 0.004 ? d[k] + (s[k] - d[k]) * t : s[k];
      dst[i + k] = (m ? plain + (m[k] - plain) * keep : plain) * 255 + 0.5;
    }
    dst[i + 3] = outA * 255 + 0.5;
  }
}

let maskCanvas = null;
// Brute brush stamps, painted straight into the layer chunks.
export function paintRealStamps(engine, stamps, flow, tip, relief = null) {
  if (gpuBrush(engine, stamps, flow, tip, relief)) return;
  // CPU fallback without WebGL2 (no relief or soft edge fix).
  const layer = engine.activeLayer;
  if (!layer) return;
  const scale = engine.isStatic ? engine.dpiScale || 1 : 1;
  const lock = !!engine.layerSettings[layer]?.alphaLock;
  const opac = engine.brush.opacity ?? 1;
  const hasSel = hasActivePaintMask(engine);
  if (!maskCanvas) maskCanvas = document.createElement('canvas');
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
  const dirty = new Map();
  for (const st of stamps) {
    const size = Math.max(1, st.size);
    const reach = size * (st.angle ? 0.725 : 0.5) + 2;
    const p = current(engine.app, st.x, st.y);
    const mix = makeMixer(p);
    const cs = engine.chunkSize;
    const xs = engine.isStatic ? [0, 0] : [Math.floor((st.x - reach) / cs), Math.floor((st.x + reach) / cs)];
    const ys = engine.isStatic ? [0, 0] : [Math.floor((st.y - reach) / cs), Math.floor((st.y + reach) / cs)];
    const parts = [];
    for (let cx = xs[0]; cx <= xs[1]; cx++) {
      for (let cy = ys[0]; cy <= ys[1]; cy++) {
        const chunk = engine._getChunk(cx, cy);
        const ctx = chunk?.ctxs?.[layer];
        if (!ctx) continue;
        const lx = engine.isStatic ? -engine.staticWidth / 2 : cx * cs;
        const ly = engine.isStatic ? -engine.staticHeight / 2 : cy * cs;
        const cv = chunk.canvases[layer];
        const x0 = Math.max(0, Math.floor((st.x - reach - lx) * scale));
        const y0 = Math.max(0, Math.floor((st.y - reach - ly) * scale));
        const x1 = Math.min(cv.width, Math.ceil((st.x + reach - lx) * scale));
        const y1 = Math.min(cv.height, Math.ceil((st.y + reach - ly) * scale));
        if (x1 <= x0 || y1 <= y0) continue;
        const id = `${cx},${cy}`;
        const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        if (engine.isDrawing || engine._isEndingStroke) backupChunkRect(engine, chunk, id, rect, { layer });
        parts.push({ id, chunk, ctx, lx, ly, rect, img: ctx.getImageData(x0, y0, rect.w, rect.h) });
      }
    }
    if (!parts.length) continue;
    const main = hexRgb(st.color || engine.brush.color);
    const under = p.amount > 0 ? averageOf(parts.reduce((a, b) => (a.img.data.length > b.img.data.length ? a : b)).img.data) : null;
    const colour = loadColour(main, under, p);
    const alpha = clamp01(flow * (st.opacity ?? 1) * opac);
    for (const part of parts) {
      const { rect, lx, ly, img, ctx, id, chunk } = part;
      if (maskCanvas.width < rect.w || maskCanvas.height < rect.h) {
        maskCanvas.width = Math.max(maskCanvas.width, rect.w);
        maskCanvas.height = Math.max(maskCanvas.height, rect.h);
      }
      mctx.clearRect(0, 0, rect.w, rect.h);
      mctx.save();
      mctx.translate((st.x - lx) * scale - rect.x, (st.y - ly) * scale - rect.y);
      if (st.angle) mctx.rotate(st.angle);
      const s = size * scale;
      if (tip) mctx.drawImage(tip, -s / 2, -s / 2, s, s);
      else { mctx.beginPath(); mctx.arc(0, 0, s / 2, 0, Math.PI * 2); mctx.fill(); }
      mctx.restore();
      if (hasSel) applySelectionMaskToCtx(engine, mctx, lx + rect.x / scale, ly + rect.y / scale, 0, 0, rect.w, rect.h, scale, 'destination-in');
      blend(img.data, mctx.getImageData(0, 0, rect.w, rect.h).data, alpha, mix, colour, lock, true);
      ctx.putImageData(img, rect.x, rect.y);
      const m = dirty.get(id) || { chunk, x0: Infinity, y0: Infinity, x1: 0, y1: 0 };
      m.x0 = Math.min(m.x0, rect.x); m.y0 = Math.min(m.y0, rect.y);
      m.x1 = Math.max(m.x1, rect.x + rect.w); m.y1 = Math.max(m.y1, rect.y + rect.h);
      dirty.set(id, m);
    }
  }
  for (const [id, m] of dirty) {
    const r = { x: m.x0, y: m.y0, w: m.x1 - m.x0, h: m.y1 - m.y0 };
    engine._markDirty(id, layer, false, false, false, false, r);
    engine.gpuRenderer?.markChunkLayerDirty(m.chunk, layer, r);
  }
}

// Brute smudge deposit: the carried paint (stampCanvas) goes onto the region
// with pigment mixing, with Colour Rate adding brush paint to what is carried.
export function depositSmudge(engine, segCtx, stampCtx, px, py, size, angle, alpha) {
  const reach = size * (angle ? 0.725 : 0.5) + 1;
  const x = Math.floor(px - reach), y = Math.floor(py - reach), w = Math.ceil(reach * 2) + 1;
  const p = current(engine.app, px, py);
  const mix = makeMixer(p);
  if (!maskCanvas) maskCanvas = document.createElement('canvas');
  if (maskCanvas.width < w || maskCanvas.height < w) maskCanvas.width = maskCanvas.height = Math.max(maskCanvas.width, w);
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
  mctx.clearRect(0, 0, w, w);
  mctx.save();
  mctx.translate(px - x, py - y);
  if (angle) mctx.rotate(angle);
  mctx.drawImage(stampCtx.canvas, -size / 2, -size / 2, size, size);
  mctx.restore();
  const under = segCtx.getImageData(x, y, w, w);
  const carried = mctx.getImageData(0, 0, w, w);
  if (p.colourRate > 0) {
    const paint = loadColour(hexRgb(engine.brush.color), p.amount > 0 ? averageOf(under.data) : null, p);
    const d = [0, 0, 0], c = carried.data;
    for (let i = 0; i < c.length; i += 4) {
      if (!c[i + 3]) continue;
      d[0] = c[i] / 255; d[1] = c[i + 1] / 255; d[2] = c[i + 2] / 255;
      const m = mix(d, paint, p.colourRate, true);
      c[i] = m[0] * 255; c[i + 1] = m[1] * 255; c[i + 2] = m[2] * 255;
    }
  }
  blend(under.data, carried.data, alpha, mix, null, false, false);
  segCtx.putImageData(under, x, y);
}
