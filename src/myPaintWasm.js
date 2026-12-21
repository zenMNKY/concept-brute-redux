import { backupChunkRect } from './engine/backupPool.js';
import { logEvent } from './appLogger.js';

// Lazy loader + stroke engine for the libmypaint WASM module (built in
// CI by scripts/build-libmypaint-wasm.sh into dist/libmypaint.js/.wasm).
// When the module is unavailable every function resolves to null/false
// and the app keeps using the JS mapping in myPaintBrushes.js.
//
// Dab rendering: libmypaint computes per-dab parameters (position,
// radius, opacity, hardness, colour, angle, aspect, eraser, spectral
// pigment factor) — including all input curves and dynamics. Dabs are
// rendered onto chunk canvases here: normal/eraser dabs via canvas
// gradients, pigment dabs (paint > 0) via a JS port of libmypaint's
// spectral BlendMode_Normal_Paint (weighted geometric mean of spectral
// reflectances, tables from helpers.c).

let loadPromise = null;
let loadError = '';
export function getMyPaintLoadError() { return loadError; }
let wasmModule = null;
let selfTestDone = false;
let api = null; // wrapped cwrap set
let currentHandle = null;
let currentKey = '';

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
const SPECTRAL_R = [0.009281362787953, 0.009732627042016, 0.011254252737167, 0.015105578649573, 0.024797924177217, 0.083622585502406, 0.977865045723212, 1.0, 0.999961046144372, 0.999999992756822];
const SPECTRAL_G = [0.002854127435775, 0.003917589679914, 0.012132151699187, 0.748259205918013, 1.0, 0.865695937531795, 0.037477469241101, 0.022816789725717, 0.021747419446456, 0.021384940572308];
const SPECTRAL_B = [0.537052150373386, 0.546646402401469, 0.575501819073983, 0.258778829633924, 0.041709923751716, 0.012662638828324, 0.007485593127390, 0.006766900622462, 0.006699764779016, 0.006676219883241];
const T_MATRIX = [
  [0.026595621243689, 0.049779426257903, 0.022449850859496, -0.218453689278271, -0.256894883201278, 0.445881722194840, 0.772365886289756, 0.194498761382537, 0.014038157587820, 0.007687264480513],
  [-0.032601672674412, -0.061021043498478, -0.052490001018404, 0.206659098273522, 0.572496335158169, 0.317837248815438, -0.021216624031211, -0.019387668756117, -0.001521339050858, -0.000835181622534],
  [0.339475473216284, 0.635401374177222, 0.771520797089589, 0.113222640692379, -0.055251113343776, -0.048222578468680, -0.012966666339586, -0.001523814504223, -0.000094718948810, -0.000051604594741]
];
const WGM_EPS = 0.001;

function rgbToSpectral(r, g, b, out) {
  const offset = 1 - WGM_EPS;
  r = r * offset + WGM_EPS;
  g = g * offset + WGM_EPS;
  b = b * offset + WGM_EPS;
  for (let i = 0; i < 10; i++) out[i] = SPECTRAL_R[i] * r + SPECTRAL_G[i] * g + SPECTRAL_B[i] * b;
}

function spectralToRgb(spec, out) {
  const offset = 1 - WGM_EPS;
  for (let c = 0; c < 3; c++) {
    let t = 0;
    for (let i = 0; i < 10; i++) t += T_MATRIX[c][i] * spec[i];
    out[c] = Math.max(0, Math.min(1, (t - WGM_EPS) / offset));
  }
}

const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const linearToSrgb = (v) => {
  v = Math.max(0, Math.min(1, v));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
};

function chunkOrigin(engine, chunk) {
  if (engine.isStatic) {
    return { x: -engine.staticWidth * 0.5, y: -engine.staticHeight * 0.5 };
  }
  return { x: chunk.cx * engine.chunkSize, y: chunk.cy * engine.chunkSize };
}

// Draw libmypaint dabs onto the active layer's chunk canvases.
// Returns true when at least one chunk was touched.
export function drawMyPaintDabs(engine, dabs) {
  if (!engine || !dabs || !dabs.length) return false;
  const layer = engine.activeLayer;
  if (layer === 0) return false;
  const chunks = Array.from(engine.chunks.entries());
  if (!chunks.length) return false;
  const scale = engine.isStatic ? (engine.dpiScale || 1) : 1;
  let touched = false;
  // Freeze guard: process at most this many dabs synchronously; the rest
  // are queued and drawn on following animation frames (see below).
  const dabLimit = Math.min(dabs.length, 600 * 12);
  if (dabs.length > dabLimit) {
    const rest = dabs.slice(dabLimit);
    engine._mpPendingDabs = (engine._mpPendingDabs || []).concat([rest]);
    if (!engine._mpDabRaf) {
      const flushPending = () => {
        engine._mpDabRaf = 0;
        const pending = engine._mpPendingDabs || [];
        engine._mpPendingDabs = [];
        for (const arr of pending) drawMyPaintDabs(engine, arr);
      };
      engine._mpDabRaf = requestAnimationFrame(flushPending);
    }
  }
  const specA = new Float32Array(10);
  const specB = new Float32Array(10);
  const specR = new Float32Array(10);
  const rgbR = [0, 0, 0];

    const dabStats = { total: 0, pigment: 0, eraserish: 0, maxPaint: 0, maxOpaque: 0 };
  try {
    if (!drawMyPaintDabs._dabProbe) {
      drawMyPaintDabs._dabProbe = true;
      logEvent('MYPAINT-DAB-PROBE', [
        `count=${Math.floor(dabs.length / 12)} first=[${Array.from(dabs.slice(0, 12)).map((v) => Math.round(v * 1000) / 1000).join(',')}]`
      ]);
    }
  } catch (_) {}

  // Create any missing chunks overlapped by this batch (regular stamps do
  // this via _getChunk; without it MyPaint painting clips at the boundary
  // of previously-visited chunks - "paints in a small section only").
  {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (let d = 0; d < dabLimit; d += 12) {
      const rr = dabs[d + 2] * Math.max(1, dabs[d + 9] || 1) + 2;
      bx0 = Math.min(bx0, dabs[d] - rr); bx1 = Math.max(bx1, dabs[d] + rr);
      by0 = Math.min(by0, dabs[d + 1] - rr); by1 = Math.max(by1, dabs[d + 1] + rr);
    }
    if (Number.isFinite(bx0) && typeof engine._getChunk === 'function' && engine.chunkSize) {
      const cs = engine.chunkSize;
      const cx0 = engine.isStatic ? 0 : Math.floor(bx0 / cs);
      const cx1 = engine.isStatic ? 0 : Math.floor(bx1 / cs);
      const cy0 = engine.isStatic ? 0 : Math.floor(by0 / cs);
      const cy1 = engine.isStatic ? 0 : Math.floor(by1 / cs);
      let created = 0;
      for (let cx = cx0; cx <= cx1 && created < 64; cx++) {
        for (let cy = cy0; cy <= cy1 && created < 64; cy++) {
          const before = engine.chunks.size;
          engine._getChunk(cx, cy);
          if (engine.chunks.size !== before) created++;
        }
      }
      if (created > 0) {
        chunks.length = 0;
        engine.chunks.forEach((c, id) => chunks.push([id, c]));
      }
    }
  }

  // Pre-filter chunks by the whole batch's bounding box (once per call,
  // not per dab) - big win when many chunks exist.
  let batchChunks = chunks;
  {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let d = 0; d < dabLimit; d += 12) {
      const rr = dabs[d + 2] * Math.max(1, dabs[d + 9] || 1) + 2;
      bx0 = Math.min(bx0, dabs[d] - rr); bx1 = Math.max(bx1, dabs[d] + rr);
      by0 = Math.min(by0, dabs[d + 1] - rr); by1 = Math.max(by1, dabs[d + 1] + rr);
    }
    if (Number.isFinite(bx0)) {
      batchChunks = chunks.filter(([, chunk]) => {
        const o = chunkOrigin(engine, chunk);
        return !(bx1 < o.x || bx0 > o.x + chunk.width || by1 < o.y || by0 > o.y + chunk.height);
      });
    }
  }

  for (let d = 0; d < dabLimit; d += 12) {
    const x = dabs[d], y = dabs[d + 1], radius = Math.max(0.1, dabs[d + 2]);
    const opaque = Math.max(0, Math.min(1, dabs[d + 3]));
    const hardness = Math.max(0, Math.min(1, dabs[d + 4]));
    const cr = dabs[d + 5], cg = dabs[d + 6], cb = dabs[d + 7]; // linear straight
    const angle = dabs[d + 8];
    const aspect = Math.max(0.05, dabs[d + 9] || 1);
    const targetAlpha = Math.max(0, Math.min(1, dabs[d + 10])); // eraser_target_alpha: 1=paint, 0=erase
    const paint = Math.max(0, Math.min(1, dabs[d + 11]));
    dabStats.total++;
    if (paint > 0.01) dabStats.pigment++;
    if (targetAlpha < 0.99) dabStats.eraserish++;
    if (paint > dabStats.maxPaint) dabStats.maxPaint = paint;
    if (opaque > dabStats.maxOpaque) dabStats.maxOpaque = opaque;
    if (opaque <= 0.001) continue;

    const reach = radius * Math.max(1, aspect) + 2;
    const reachPx = reach * scale;
    // Exact axis-aligned bbox of the rotated ellipse (semi-axis a=radius
    // along angle, b=radius/aspect perpendicular) - much smaller than the
    // square reach box for elongated dabs, so per-pixel work shrinks a lot.
    const eA = radius, eB = radius / aspect;
    const cosT = Math.cos(angle), sinT = Math.sin(angle);
    const halfW = Math.sqrt((eA * cosT) ** 2 + (eB * sinT) ** 2) + 2;
    const halfH = Math.sqrt((eA * sinT) ** 2 + (eB * cosT) ** 2) + 2;
    const halfWPx = halfW * scale, halfHPx = halfH * scale;
    const cosA = Math.cos(-angle), sinA = Math.sin(-angle);

    for (const [chunkId, chunk] of batchChunks) {
      const o = chunkOrigin(engine, chunk);
      const cw = chunk.width, ch = chunk.height;
      if (x + halfW < o.x || x - halfW > o.x + cw || y + halfH < o.y || y - halfH > o.y + ch) continue;
      const ctx = chunk.ctxs && chunk.ctxs[layer];
      if (!ctx) continue;
      // History: snapshot this chunk region BEFORE first modification in the
      // stroke, exactly like the CPU stamp path (backupChunkRect). Without
      // it undo/redo only restore the stroke-start chunk (fragment leftovers).
      if (engine.isDrawing || engine._isEndingStroke) {
        try { backupChunkRect(engine, chunk, chunkId, {
          x: Math.max(0, Math.floor((x - o.x) * scale - halfWPx)),
          y: Math.max(0, Math.floor((y - o.y) * scale - halfHPx)),
          w: Math.min(chunk.width, Math.ceil((x - o.x) * scale + halfWPx)) - Math.max(0, Math.floor((x - o.x) * scale - halfWPx)),
          h: Math.min(chunk.height, Math.ceil((y - o.y) * scale + halfHPx)) - Math.max(0, Math.floor((y - o.y) * scale - halfHPx))
        }, { layer }); } catch (backupErr) {
          try { logEvent('MYPAINT-BACKUP-ERROR', [String(backupErr?.message || backupErr)]); } catch (_) {}
        }
      }
      const lx = (x - o.x) * scale, ly = (y - o.y) * scale;
      const radiusPx = radius * scale;

      const bboxAreaPx = (2 * halfWPx) * (2 * halfHPx);
      const usePerPixel = (paint > 0.01 || targetAlpha < 0.99) && bboxAreaPx <= 60000;
      if (usePerPixel) {
        // Per-pixel path (pigment spectral blend and/or eraser). Huge pigment
        // dabs fall through to the gradient path below to avoid freezes.
        const x0 = Math.max(0, Math.floor(lx - halfWPx)), x1 = Math.min(cw, Math.ceil(lx + halfWPx));
        const y0 = Math.max(0, Math.floor(ly - halfHPx)), y1 = Math.min(ch, Math.ceil(ly + halfHPx));
        if (x1 <= x0 || y1 <= y0) continue;
        const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
        const px = img.data;
        rgbToSpectral(cr, cg, cb, specA);
        for (let py = y0; py < y1; py++) {
          for (let pxx = x0; pxx < x1; pxx++) {
            const dx = pxx + 0.5 - lx, dy = py + 0.5 - ly;
            const ex = dx * cosA - dy * sinA;
            const ey = dx * sinA + dy * cosA;
            const norm = Math.sqrt((ex / radiusPx) ** 2 + (ey * aspect / radiusPx) ** 2);
            if (norm >= 1) continue;
            let mask;
            if (hardness >= 0.999) mask = 1;
            else if (norm <= hardness) mask = 1;
            else {
              const t = (1 - norm) / Math.max(0.001, 1 - hardness);
              mask = t * t * (3 - 2 * t);
            }
            if (mask <= 0.001) continue;
            const idx = ((py - y0) * (x1 - x0) + (pxx - x0)) * 4;
            // Premultiplied linear working values (mirror process_op in
            // mypaint-tiled-surface.c: normal portion, then pigment portion).
            let ba = px[idx + 3] / 255;
            let pr = srgbToLinear(px[idx] / 255);
            let pg = srgbToLinear(px[idx + 1] / 255);
            let pb = srgbToLinear(px[idx + 2] / 255);
            if (paint < 1) {
              const opaRaw = mask * opaque * (1 - paint);
              const opaB = 1 - opaRaw;
              const opaA = opaRaw * targetAlpha;
              pr = opaA * cr + opaB * pr;
              pg = opaA * cg + opaB * pg;
              pb = opaA * cb + opaB * pb;
              ba = opaA + opaB * ba;
            }
            if (paint > 0) {
              const opaRaw = mask * opaque * paint;
              const opaB = 1 - opaRaw;
              const opaA2 = opaRaw * targetAlpha;
              const opaOut = opaA2 + opaB * ba;
              const bScaled = ba * 8 - 3;
              const specFac = Math.max(0, Math.min(1, 0.5 + bScaled / (1 + Math.abs(bScaled) * 1.65)));
              const addFac = 1 - specFac;
              let fr = opaA2 * cr + opaB * pr;
              let fg = opaA2 * cg + opaB * pg;
              let fb = opaA2 * cb + opaB * pb;
              if (specFac > 0 && ba > 0) {
                rgbToSpectral(pr / ba, pg / ba, pb / ba, specB);
                const facA = (opaRaw / Math.max(opaRaw + opaB * ba, 0.0001)) * targetAlpha;
                const facB = 1 - facA;
                for (let i = 0; i < 10; i++) {
                  specR[i] = Math.pow(Math.max(specA[i], 0), facA) * Math.pow(Math.max(specB[i], 0), facB);
                }
                spectralToRgb(specR, rgbR);
                fr = addFac * fr + specFac * rgbR[0] * opaOut;
                fg = addFac * fg + specFac * rgbR[1] * opaOut;
                fb = addFac * fb + specFac * rgbR[2] * opaOut;
              }
              pr = fr; pg = fg; pb = fb; ba = opaOut;
            }
            px[idx] = Math.round(linearToSrgb(Math.max(0, Math.min(1, pr))) * 255);
            px[idx + 1] = Math.round(linearToSrgb(Math.max(0, Math.min(1, pg))) * 255);
            px[idx + 2] = Math.round(linearToSrgb(Math.max(0, Math.min(1, pb))) * 255);
            px[idx + 3] = Math.round(Math.max(0, Math.min(1, ba)) * 255);
          }
        }
        ctx.putImageData(img, x0, y0);
      } else {
        // Fast path: elliptical radial-gradient dab, normal blend.
        const sr = linearToSrgb(cr), sg = linearToSrgb(cg), sb = linearToSrgb(cb);
        const col = `rgba(${Math.round(sr * 255)},${Math.round(sg * 255)},${Math.round(sb * 255)},`;
        ctx.save();
        try {
          ctx.globalCompositeOperation = 'source-over';
          ctx.translate(lx, ly);
          ctx.rotate(angle);
          ctx.scale(1, 1 / aspect);
          const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radiusPx);
          grad.addColorStop(0, `${col}${opaque})`);
          grad.addColorStop(Math.max(0.001, hardness * 0.85), `${col}${opaque})`);
          grad.addColorStop(1, `${col}0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, radiusPx, 0, Math.PI * 2);
          ctx.fill();
        } finally {
          ctx.restore();
        }
      }

      touched = true;
      try { engine._markDirty(chunkId, layer); } catch (_) {}
      engine.strokeMinX = Math.min(engine.strokeMinX ?? Infinity, x - reach);
      engine.strokeMaxX = Math.max(engine.strokeMaxX ?? -Infinity, x + reach);
      engine.strokeMinY = Math.min(engine.strokeMinY ?? Infinity, y - reach);
      engine.strokeMaxY = Math.max(engine.strokeMaxY ?? -Infinity, y + reach);
    }
  }
  if (dabStats.total > 0) {
    try {
      const now = performance.now();
      if (!drawMyPaintDabs._lastLog || now - drawMyPaintDabs._lastLog > 2000) {
        drawMyPaintDabs._lastLog = now;
        logEvent('MYPAINT-DABS', [
          `total=${dabStats.total} pigment=${dabStats.pigment} eraserish=${dabStats.eraserish}`,
          `maxPaint=${dabStats.maxPaint.toFixed(3)} maxOpaque=${dabStats.maxOpaque.toFixed(3)}`,
          `touched=${touched} batchChunks=${batchChunks.length}`
        ]);
      }
    } catch (_) {}
  }
  return touched;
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
    console.info(`[MyPaint] libmypaint WASM ready, synthetic stroke produced ${total} dabs (pigment via paint_mode)`);
    return total;
  } catch (err) {
    console.warn('libmypaint WASM self-test failed:', err);
    return 0;
  }
}
