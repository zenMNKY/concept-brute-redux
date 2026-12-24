import { backupChunkRect } from './engine/backupPool.js';
import { logEvent } from './appLogger.js';

// Lazy loader + stroke engine for the libmypaint WASM module (built in
// CI by scripts/build-libmypaint-wasm.sh into dist/libmypaint.js/.wasm).
// When the module is unavailable every function resolves to null/false
// and the app keeps using the JS mapping in myPaintBrushes.js.
//
// Dab rendering: libmypaint computes per-dab parameters including all input
// curves and dynamics; this file blends them onto chunk canvases (normal,
// eraser, lock alpha, colorize). Physical/spectral mixing is disabled.

let loadPromise = null;
let loadError = '';
export function getMyPaintLoadError() { return loadError; }
let wasmModule = null;
let selfTestDone = false;
let api = null; // wrapped cwrap set
let currentHandle = null;
let currentKey = '';
let currentBrush = null;

export function ensureMyPaintWasm() {
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = './libmypaint.js';
          s.onload = resolve;
          s.onerror = () => reject(new Error('libmypaint.js load failed (missing from APK?)'));
          document.head.appendChild(s);
        });
        const factory = window.createMyPaintModule;
        if (!factory) { loadError = 'createMyPaintModule missing'; return null; }
        // Fetch the .wasm as bytes ourselves: instantiateStreaming often
        // fails in Android WebViews when the .wasm MIME type is wrong.
        const opts = {};
        try {
          const resp = await fetch('./libmypaint.wasm');
          if (resp.ok) opts.wasmBinary = await resp.arrayBuffer();
          else loadError = `wasm fetch HTTP ${resp.status}`;
        } catch (e) {
          loadError = `wasm fetch failed: ${e?.message || e}`;
        }
        if (!opts.wasmBinary) {
          opts.locateFile = (path) => (path.endsWith('.wasm') ? './libmypaint.wasm' : path);
        }
        wasmModule = await factory(opts);
        api = {
          init: wasmModule.cwrap('brute_init', 'number', []),
          brushNew: wasmModule.cwrap('brute_brush_new', 'number', []),
          brushFree: wasmModule.cwrap('brute_brush_free', null, ['number']),
          fromJson: wasmModule.cwrap('brute_brush_from_json', 'number', ['number', 'string']),
          fromDefaults: wasmModule.cwrap('brute_brush_from_defaults', null, ['number']),
          setBase: wasmModule.cwrap('brute_set_base_by_name', null, ['number', 'string', 'number']),
          newStroke: wasmModule.cwrap('brute_new_stroke', null, ['number']),
          strokeTo: wasmModule.cwrap('brute_stroke_to_2', 'number', ['number', 'number', 'number', 'number', 'number', 'number', 'number', 'number']),
          dabsPtr: wasmModule.cwrap('brute_dabs', 'number', []),
          dabCount: wasmModule.cwrap('brute_dab_count', 'number', [])
        };
        api.init();
        return wasmModule;
      } catch (err) {
        loadError = String(err?.message || err).slice(0, 90);
        console.warn('libmypaint WASM unavailable, using JS MyPaint mapping:', err);
        // Allow a retry on the next brush selection (transient load failures).
        loadPromise = null;
        return null;
      }
    })();
  }
  return loadPromise;
}

export function setMyPaintSampler(fn) {
  globalThis.__bruteSampleColor = fn;
}

// Serialize a parsed brush (myPaintBrushes.js format) into the
// libmypaint JSON brush format (version 3) for mypaint_brush_from_string.
// Setting/input names known to libmypaint 1.6.1 (vendored brushsettings.json).
// Unknown names make mypaint_brush_from_string abort that setting, so filter.
const KNOWN_SETTINGS = new Set(['opaque', 'opaque_multiply', 'opaque_linearize', 'radius_logarithmic', 'hardness', 'anti_aliasing', 'dabs_per_basic_radius', 'dabs_per_actual_radius', 'dabs_per_second', 'radius_by_random', 'speed1_slowness', 'speed2_slowness', 'speed1_gamma', 'speed2_gamma', 'offset_by_random', 'offset_by_speed', 'offset_by_speed_slowness', 'slow_tracking', 'slow_tracking_per_dab', 'tracking_noise', 'color_h', 'color_s', 'color_v', 'restore_color', 'change_color_h', 'change_color_l', 'change_color_hsl_s', 'change_color_v', 'change_color_hsv_s', 'smudge', 'smudge_length', 'smudge_radius_log', 'eraser', 'stroke_threshold', 'stroke_duration_logarithmic', 'stroke_holdtime', 'custom_input', 'custom_input_slowness', 'elliptical_dab_ratio', 'elliptical_dab_angle', 'direction_filter', 'lock_alpha', 'colorize', 'snap_to_pixel', 'pressure_gain_log', 'gridmap_scale', 'gridmap_scale_x', 'gridmap_scale_y', 'smudge_length_log', 'smudge_bucket', 'smudge_transparency', 'offset_y', 'offset_x', 'offset_angle', 'offset_angle_asc', 'offset_angle_view', 'offset_angle_2', 'offset_angle_2_asc', 'offset_angle_2_view', 'offset_angle_adj', 'offset_multiplier', 'posterize', 'posterize_num', 'paint_mode']);
const KNOWN_INPUTS = new Set(['pressure', 'speed1', 'speed2', 'random', 'stroke', 'direction', 'tilt_declination', 'tilt_ascension', 'custom', 'direction_angle', 'attack_angle', 'tilt_declinationx', 'tilt_declinationy', 'gridmap_x', 'gridmap_y', 'viewzoom', 'barrel_rotation', 'brush_radius']);
let lastLoadOk = false;
export function getMyPaintLoadState() {
  return { ready: !!currentHandle, fromJsonOk: lastLoadOk };
}

export function brushToLibMyPaintJson(brush) {
  const settings = {};
  const src = (brush && brush.settings) || {};
  Object.keys(src).forEach((key) => {
    if (!KNOWN_SETTINGS.has(key)) return;
    const s = src[key] || {};
    const inputs = {};
    const curves = s.curves || {};
    Object.keys(curves).forEach((inputName) => {
      if (KNOWN_INPUTS.has(inputName)) inputs[inputName] = curves[inputName];
    });
    settings[key] = {
      base_value: Number.isFinite(s.value) ? s.value : 0,
      inputs
    };
  });
  // Physical (spectral) mixing is deliberately disabled for MyPaint brushes:
  // paint_mode is forced to 0, whatever the .myb asks for.
  settings.paint_mode = { base_value: 0, inputs: {} };
  return JSON.stringify({ version: 3, settings });
}

// libmypaint's linear-sRGB stroke path expects COLOR_H/S/V derived from
// the LINEAR colour. Feeding sRGB HSV made every dab render pale/washed
// (values were gamma-decoded a second time on the way out). Convert first.
function hexToLinearHsv(colorHex) {
  const [r255, g255, b255] = hexToRgb255(colorHex);
  const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return rgbToHsv01(toLin(r255 / 255), toLin(g255 / 255), toLin(b255 / 255));
}

function rgbToHsv01(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h / 360, max === 0 ? 0 : d / max, max];
}

function simpleHash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return `${str.length}:${h}`;
}

function buildHandleSync(brush, colorHex) {
  if (!api || !brush) return null;
  const key = `${brush.id}|${simpleHash(brushToLibMyPaintJson(brush))}|${colorHex || ''}`;
  if (currentHandle && currentKey === key) return currentHandle;
  if (currentHandle) { try { api.brushFree(currentHandle); } catch (_) {} currentHandle = null; }
  const handle = api.brushNew();
  if (!handle) return null;
  const ok = api.fromJson(handle, brushToLibMyPaintJson(brush));
  lastLoadOk = !!ok;
  if (!ok) api.fromDefaults(handle);
  api.setBase(handle, 'paint_mode', 0);
  currentBrush = brush;
  const [h, s, v] = hexToLinearHsv(colorHex);
  api.setBase(handle, 'color_h', h);
  api.setBase(handle, 'color_s', s);
  api.setBase(handle, 'color_v', v);
  currentHandle = handle;
  currentKey = key;
  return handle;
}

// Create (or reuse) the native brush for the given .myb brush + colour.
// Returns the handle number, or null when WASM is unavailable.
export async function ensureMyPaintBrushHandle(brush, colorHex) {
  const mod = await ensureMyPaintWasm();
  if (!mod || !api || !brush) return null;
  try {
    return buildHandleSync(brush, colorHex);
  } catch (err) {
    console.warn('libmypaint brush setup failed, using JS mapping:', err);
    return null;
  }
}

// Synchronous variant for use inside the stroke path (module already loaded).
export function syncMyPaintBrushHandle(brush, colorHex) {
  if (!api || !brush) return null;
  try { return buildHandleSync(brush, colorHex); } catch (_) { return null; }
}

function hexToRgb255(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '#000000'));
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function setMyPaintColor(colorHex) {
  if (!api || !currentHandle) return false;
  try {
    const [h, s, v] = hexToLinearHsv(colorHex);
    api.setBase(currentHandle, 'color_h', h);
    api.setBase(currentHandle, 'color_s', s);
    api.setBase(currentHandle, 'color_v', v);
    return true;
  } catch (_) { return false; }
}

export function beginMyPaintStroke() {
  if (!api || !currentHandle) return false;
  try { api.newStroke(currentHandle); return true; } catch (_) { return false; }
}

// Feed one pointer sample; returns copied dab floats:
// [x,y,radius,opaque,hardness,r,g,b,angle,aspect,eraser_target_alpha,paint] * n (linear sRGB colours)
export function strokeMyPaintDabs(x, y, pressure, dt, viewzoom) {
  if (!api || !currentHandle) return null;
  try {
    const count = api.strokeTo(currentHandle, x, y, pressure, 0, 0, dt, viewzoom);
    if (!count) return new Float32Array(0);
    const ptr = api.dabsPtr();
    return wasmModule.HEAPF32.slice(ptr / 4, ptr / 4 + count * 12);
  } catch (err) {
    console.warn('libmypaint stroke failed:', err);
    return null;
  }
}

// ------------------------------------------------------------ dab rendering
// Dabs are blended in premultiplied linear float tiles that live for one
// stroke. Chunk canvases are read once per tile and only written back, so
// there is no getImageData per segment, low-opacity build-up is not lost to
// 8-bit rounding, and smudge sampling sees the dabs already painted.
const TILE = 128;
const MAX_TILES = 320;
const tiles = new Map();
const DECODE = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  DECODE[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
const ENC_N = 16384;
const ENCODE = new Uint8ClampedArray(ENC_N + 1);
for (let i = 0; i <= ENC_N; i++) {
  const v = i / ENC_N;
  ENCODE[i] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
}

export function resetMyPaintTiles() { tiles.clear(); }

function chunkOrigin(engine, chunk) {
  if (engine.isStatic) {
    return { x: -engine.staticWidth * 0.5, y: -engine.staticHeight * 0.5 };
  }
  return { x: chunk.cx * engine.chunkSize, y: chunk.cy * engine.chunkSize };
}

function getTile(chunkId, chunk, layer, tx, ty) {
  const key = `${chunkId}|${layer}|${tx}|${ty}`;
  let t = tiles.get(key);
  if (t) return t;
  const ctx = chunk.ctxs && chunk.ctxs[layer];
  if (!ctx) return null;
  const x = tx * TILE, y = ty * TILE;
  const w = Math.min(TILE, chunk.width - x), h = Math.min(TILE, chunk.height - y);
  if (w <= 0 || h <= 0) return null;
  const img = ctx.getImageData(x, y, w, h);
  const src = img.data;
  const f = new Float32Array(w * h * 4);
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3] / 255;
    if (!a) continue;
    f[i] = DECODE[src[i]] * a;
    f[i + 1] = DECODE[src[i + 1]] * a;
    f[i + 2] = DECODE[src[i + 2]] * a;
    f[i + 3] = a;
  }
  t = { chunkId, chunk, layer, ctx, x, y, w, h, img, f, x0: w, y0: h, x1: 0, y1: 0 };
  tiles.set(key, t);
  return t;
}

// Encode dirty tile rects, back them up for undo, and write them to canvas.
function flushTiles(engine) {
  const marked = new Map();
  for (const t of tiles.values()) {
    if (t.x1 <= t.x0 || t.y1 <= t.y0) continue;
    const rect = { x: t.x + t.x0, y: t.y + t.y0, w: t.x1 - t.x0, h: t.y1 - t.y0 };
    if (engine.isDrawing || engine._isEndingStroke) {
      try {
        backupChunkRect(engine, t.chunk, t.chunkId, rect, { layer: t.layer });
      } catch (err) {
        try { logEvent('MYPAINT-BACKUP-ERROR', [String(err?.message || err)]); } catch (_) {}
      }
    }
    const { f } = t, d = t.img.data;
    for (let y = t.y0; y < t.y1; y++) {
      for (let x = t.x0, i = (y * t.w + t.x0) * 4; x < t.x1; x++, i += 4) {
        const a = f[i + 3];
        if (a <= 0.0019) { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; continue; }
        const k = ENC_N / a;
        const r = f[i] * k, g = f[i + 1] * k, b = f[i + 2] * k;
        d[i] = ENCODE[r >= ENC_N ? ENC_N : r > 0 ? r | 0 : 0];
        d[i + 1] = ENCODE[g >= ENC_N ? ENC_N : g > 0 ? g | 0 : 0];
        d[i + 2] = ENCODE[b >= ENC_N ? ENC_N : b > 0 ? b | 0 : 0];
        d[i + 3] = a * 255 + 0.5;
      }
    }
    t.ctx.putImageData(t.img, t.x, t.y, t.x0, t.y0, rect.w, rect.h);
    let m = marked.get(t.chunkId);
    if (!m) marked.set(t.chunkId, m = { layer: t.layer, x0: Infinity, y0: Infinity, x1: 0, y1: 0 });
    m.x0 = Math.min(m.x0, rect.x); m.y0 = Math.min(m.y0, rect.y);
    m.x1 = Math.max(m.x1, rect.x + rect.w); m.y1 = Math.max(m.y1, rect.y + rect.h);
    t.x0 = t.w; t.y0 = t.h; t.x1 = 0; t.y1 = 0;
  }
  for (const [id, m] of marked) {
    try {
      engine._markDirty(id, m.layer, false, false, false, false,
        { x: m.x0, y: m.y0, w: m.x1 - m.x0, h: m.y1 - m.y0 });
    } catch (_) {}
  }
  if (tiles.size > MAX_TILES) tiles.clear(); // all flushed, safe to drop
}

// Draw libmypaint dabs on the active layer. Dab layout (12 floats):
// x,y,radius,opaque,hardness,r,g,b,angle,aspect,eraser_target_alpha,flags
export function drawMyPaintDabs(engine, dabs, opts = {}) {
  if (!engine || !dabs || !dabs.length) return false;
  const layer = engine.activeLayer;
  if (layer === 0) return false;
  const scale = engine.isStatic ? (engine.dpiScale || 1) : 1;
  const cs = engine.chunkSize;
  let touched = false;

  for (let d = 0; d < dabs.length; d += 12) {
    const x = dabs[d], y = dabs[d + 1];
    const radius = Math.max(0.1, dabs[d + 2]);
    const opaque = Math.max(0, Math.min(1, dabs[d + 3]));
    if (opaque <= 0.001 || !Number.isFinite(x + y + radius)) continue;
    const hardness = Math.max(0.0001, Math.min(1, dabs[d + 4]));
    const cr = dabs[d + 5], cg = dabs[d + 6], cb = dabs[d + 7];
    const rad = (dabs[d + 8] * Math.PI) / 180;
    const aspect = Math.max(1, dabs[d + 9] || 1);
    const eraser = opts.erase ? 0 : Math.max(0, Math.min(1, dabs[d + 10]));
    const flags = dabs[d + 11];
    const colorize = opts.erase ? 0 : Math.floor(flags / 2) / 255;
    let lock = flags - 2 * Math.floor(flags / 2);
    if (opts.lockAlpha) lock = 1;
    if (opts.erase) lock = 0;
    const normal = opaque * (1 - lock) * (1 - colorize);
    const setLum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;

    if (engine.chunks.size === 0 && typeof engine._getChunk !== 'function') return false;
    const reach = radius + 1;
    if (typeof engine._getChunk === 'function' && cs && !engine.isStatic) {
      const c1 = Math.min(Math.floor((x + reach) / cs), Math.floor((x - reach) / cs) + 7);
      const r1 = Math.min(Math.floor((y + reach) / cs), Math.floor((y - reach) / cs) + 7);
      for (let cx = Math.floor((x - reach) / cs); cx <= c1; cx++) {
        for (let cy = Math.floor((y - reach) / cs); cy <= r1; cy++) engine._getChunk(cx, cy);
      }
    }

    const cos = Math.cos(rad), sin = Math.sin(rad);
    const rpx = radius * scale;
    const inv = 1 / (rpx * rpx);
    // libmypaint mask: piecewise linear in rr with a knee at hardness.
    const s1 = -(1 / hardness - 1);
    const o2 = hardness < 1 ? hardness / (1 - hardness) : 0;

    for (const [chunkId, chunk] of engine.chunks) {
      const o = chunkOrigin(engine, chunk);
      const lx = (x - o.x) * scale, ly = (y - o.y) * scale;
      const x0 = Math.max(0, Math.floor(lx - rpx)), x1 = Math.min(chunk.width, Math.ceil(lx + rpx) + 1);
      const y0 = Math.max(0, Math.floor(ly - rpx)), y1 = Math.min(chunk.height, Math.ceil(ly + rpx) + 1);
      if (x1 <= x0 || y1 <= y0) continue;

      for (let ty = (y0 / TILE) | 0; ty <= (((y1 - 1) / TILE) | 0); ty++) {
        for (let tx = (x0 / TILE) | 0; tx <= (((x1 - 1) / TILE) | 0); tx++) {
          const t = getTile(chunkId, chunk, layer, tx, ty);
          if (!t) continue;
          const f = t.f;
          const ax = Math.max(0, x0 - t.x), bx = Math.min(t.w, x1 - t.x);
          const ay = Math.max(0, y0 - t.y), by = Math.min(t.h, y1 - t.y);
          if (bx <= ax || by <= ay) continue;
          for (let py = ay; py < by; py++) {
            const dy = t.y + py + 0.5 - ly;
            for (let px = ax, i = (py * t.w + ax) * 4; px < bx; px++, i += 4) {
              const dx = t.x + px + 0.5 - lx;
              const yyr = (dy * cos - dx * sin) * aspect;
              const xxr = dy * sin + dx * cos;
              const rr = (yyr * yyr + xxr * xxr) * inv;
              if (rr > 1) continue;
              const mask = hardness >= 1 ? 1 : rr <= hardness ? 1 + rr * s1 : o2 * (1 - rr);
              if (normal > 0) {
                const opa = mask * normal;
                const oa = opa * eraser, ob = 1 - opa;
                f[i] = oa * cr + ob * f[i];
                f[i + 1] = oa * cg + ob * f[i + 1];
                f[i + 2] = oa * cb + ob * f[i + 2];
                f[i + 3] = oa + ob * f[i + 3];
              }
              if (lock > 0) {
                const opa = mask * opaque * lock;
                const oa = opa * f[i + 3], ob = 1 - opa;
                f[i] = oa * cr + ob * f[i];
                f[i + 1] = oa * cg + ob * f[i + 1];
                f[i + 2] = oa * cb + ob * f[i + 2];
              }
              if (colorize > 0 && f[i + 3] > 0) {
                const a = f[i + 3], opa = mask * opaque * colorize, ob = 1 - opa;
                const shift = (0.2126 * f[i] + 0.7152 * f[i + 1] + 0.0722 * f[i + 2]) / a - setLum;
                f[i] = opa * Math.max(0, Math.min(1, cr + shift)) * a + ob * f[i];
                f[i + 1] = opa * Math.max(0, Math.min(1, cg + shift)) * a + ob * f[i + 1];
                f[i + 2] = opa * Math.max(0, Math.min(1, cb + shift)) * a + ob * f[i + 2];
              }
            }
          }
          if (ax < t.x0) t.x0 = ax;
          if (ay < t.y0) t.y0 = ay;
          if (bx > t.x1) t.x1 = bx;
          if (by > t.y1) t.y1 = by;
          touched = true;
        }
      }
    }
    engine.strokeMinX = Math.min(engine.strokeMinX ?? Infinity, x - reach);
    engine.strokeMaxX = Math.max(engine.strokeMaxX ?? -Infinity, x + reach);
    engine.strokeMinY = Math.min(engine.strokeMinY ?? Infinity, y - reach);
    engine.strokeMaxY = Math.max(engine.strokeMaxY ?? -Infinity, y + reach);
  }
  flushTiles(engine);
  return touched;
}

// Smudge pickup: average of the visible paint layers over a disc, weighted
// towards the centre. Returns straight linear [r,g,b,a] or null.
export function sampleMyPaintColor(engine, x, y, radius) {
  const r = Math.max(1, radius || 1);
  const scale = engine.isStatic ? (engine.dpiScale || 1) : 1;
  const order = engine.getLayerOrder ? engine.getLayerOrder() : [0, 1, 2, 3];
  const stride = Math.max(1, Math.ceil((r * scale) / 8));
  let cr = 0, cg = 0, cb = 0, ca = 0, through = 1;
  for (let oi = order.length - 1; oi >= 0 && through > 0.02; oi--) {
    const layer = order[oi];
    if (layer === 0) continue;
    const ls = engine.layerSettings?.[layer];
    if (ls && ls.visible === false) continue;
    const opacity = ls && ls.opacity !== undefined ? ls.opacity : 1;
    if (opacity <= 0.001) continue;
    let pr = 0, pg = 0, pb = 0, pa = 0, weight = 0;
    for (const [chunkId, chunk] of engine.chunks) {
      const o = chunkOrigin(engine, chunk);
      const lx = (x - o.x) * scale, ly = (y - o.y) * scale, rpx = r * scale;
      const x0 = Math.max(0, Math.floor(lx - rpx)), x1 = Math.min(chunk.width, Math.ceil(lx + rpx));
      const y0 = Math.max(0, Math.floor(ly - rpx)), y1 = Math.min(chunk.height, Math.ceil(ly + rpx));
      if (x1 <= x0 || y1 <= y0) continue;
      const empty = chunk.isEmpty && chunk.isEmpty[layer];
      let t = null, tk = -1;
      for (let py = y0; py < y1; py += stride) {
        for (let px = x0; px < x1; px += stride) {
          const dx = px + 0.5 - lx, dy = py + 0.5 - ly;
          const rr = (dx * dx + dy * dy) / (rpx * rpx);
          if (rr > 1) continue;
          const w = 1 - 0.5 * rr;
          weight += w;
          if (empty) continue;
          const tx = (px / TILE) | 0, ty = (py / TILE) | 0;
          if (ty * 4096 + tx !== tk) { tk = ty * 4096 + tx; t = getTile(chunkId, chunk, layer, tx, ty); }
          if (!t) continue;
          const i = ((py - t.y) * t.w + (px - t.x)) * 4;
          pr += t.f[i] * w; pg += t.f[i + 1] * w; pb += t.f[i + 2] * w; pa += t.f[i + 3] * w;
        }
      }
    }
    if (!weight || pa <= 0) continue;
    const k = (through * opacity) / weight;
    cr += pr * k; cg += pg * k; cb += pb * k; ca += pa * k;
    through *= 1 - (pa / weight) * opacity;
  }
  if (ca <= 0.0001) return null;
  return [Math.min(1, cr / ca), Math.min(1, cg / ca), Math.min(1, cb / ca), Math.min(1, ca)];
}

// Paint one input segment. The first sample of a stroke only moves the brush:
// dtime above libmypaint's 5 s limit forces a reset at this position, so
// neither the reset flag nor slow tracking can draw from the last stroke.
// Smudging brushes are fed in short steps so pickup follows the paint.
export function paintMyPaintStroke(engine, from, to, o) {
  if (o.start) {
    resetMyPaintTiles();
    strokeMyPaintDabs(from.x, from.y, 0, 10, o.zoom);
  }
  const s = currentBrush?.settings || {};
  const smudges = !!(s.smudge && (s.smudge.value > 0 || Object.keys(s.smudge.curves || {}).length));
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  let steps = 1;
  if (smudges) {
    const radius = Math.exp(Number.isFinite(s.radius_logarithmic?.value) ? s.radius_logarithmic.value : 2);
    steps = Math.max(1, Math.min(32, Math.ceil(dist / Math.max(2, radius * 0.5))));
  }
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const dabs = strokeMyPaintDabs(
      from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k,
      o.fromPressure + (o.pressure - o.fromPressure) * k, o.dt / steps, o.zoom);
    if (dabs && dabs.length) drawMyPaintDabs(engine, dabs, o);
  }
}

// One-time smoke test: drive the real libmypaint dynamics with a short
// synthetic stroke and log how many dabs it produced (console only).
export async function selfTestMyPaintWasm(brush) {
  if (selfTestDone) return 0;
  selfTestDone = true;
  const handle = await ensureMyPaintBrushHandle(brush, '#000000');
  if (!handle) return 0;
  try {
    beginMyPaintStroke();
    let total = 0;
    for (let i = 0; i <= 10; i++) {
      const dabs = strokeMyPaintDabs(i * 10, 0, 0.8, 0.016, 0);
      total = dabs ? dabs.length / 12 : 0;
    }
    console.info(`[MyPaint] libmypaint WASM ready, synthetic stroke produced ${total} dabs (physical mixing disabled)`);
    return total;
  } catch (err) {
    console.warn('libmypaint WASM self-test failed:', err);
    return 0;
  }
}
