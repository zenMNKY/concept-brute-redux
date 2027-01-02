import { openKritaSettings } from './kritaSettings.js';
import { tipPixels } from './kritaPaint.js';
import { accent } from './accent.js';
import { openGradientEditor } from './gradientEditor.js';
import { load, compile, gradientOn, gradientAngle } from './gradientData.js';
import { bezEval } from './curveWidget.js';
// MyPaint brush support (MyPaint 2.x / libmypaint .myb brush files).
//
// The native libmypaint engine is not compiled into this web app; instead
// .myb files are parsed here and their settings are mapped onto the app's
// own stamp-brush engine (dab stamp from hardness/elliptical settings,
// radius/opacity/flow/spacing/jitter from the mapped parameters, pressure
// approximated). Unknown settings and input curves from a .myb file are
// preserved untouched so brushes round-trip faithfully.

const STORAGE_KEY = 'brute_mypaint_brushes_v1';

export const MYPAINT_INPUTS = new Set([
  'pressure', 'speed1', 'speed2', 'random', 'stroke', 'direction',
  'tilt_declination', 'tilt_azimuth', 'custom_angle',
  // libmypaint 2.x additions
  'tilt_ascension', 'direction_angle', 'attack_angle', 'tilt_declinationx',
  'tilt_declinationy', 'gridmap_x', 'gridmap_y', 'viewzoom', 'brush_radius',
  'barrel_rotation', 'custom'
]);

function uid() {
  return 'myb_' + Math.random().toString(36).slice(2, 9);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// ---------------------------------------------------------------- parser
// .myb line format:
//   setting_name base_value | input x y x y ... input x y ...
//   color r g b            (0..1 floats)
export function parseMyb(text, fallbackName = 'MYPAINT BRUSH') {
  // MyPaint 2.x .myb files are JSON: {version:3, settings:{key:{base_value, inputs:{input:[[x,y],...]}}}}
  const trimmed = String(text || '').trim();
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      if (data && data.settings && typeof data.settings === 'object') {
        const settings = {};
        Object.keys(data.settings).forEach((key) => {
          const v = data.settings[key];
          if (v && typeof v === 'object') {
            const curves = {};
            const inputs = (v.inputs && typeof v.inputs === 'object') ? v.inputs : {};
            Object.keys(inputs).forEach((inputName) => {
              const pts = inputs[inputName];
              if (Array.isArray(pts)) {
                const clean = pts
                  .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
                  .map((pt) => [pt[0], pt[1]]);
                if (clean.length) curves[inputName] = clean;
              }
            });
            settings[key] = { value: Number.isFinite(v.base_value) ? v.base_value : 0, curves };
          } else if (Number.isFinite(v)) {
            settings[key] = { value: v, curves: {} };
          }
        });
        let color = null;
        if (Array.isArray(data.color) && data.color.length >= 3) color = data.color.slice(0, 3).map((n) => parseFloat(n));
        else if (data.color && typeof data.color === 'object') {
          const c = [parseFloat(data.color.r), parseFloat(data.color.g), parseFloat(data.color.b)];
          if (c.every((n) => Number.isFinite(n))) color = c;
        }
        return {
          id: uid(),
          name: (fallbackName || 'MYPAINT BRUSH').replace(/\.myb$/i, '').toUpperCase().slice(0, 24),
          group: (typeof data.group === 'string' && data.group.trim()) ? data.group.trim() : null,
          color,
          settings
        };
      }
    } catch (_) { /* fall through to the legacy text parser */ }
  }
  const settings = {};
  let color = null;
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const tokens = line.split(/\s+/);
    const name = tokens[0];
    if (name === 'color') {
      const rgb = tokens.slice(1, 4).map((t) => parseFloat(t));
      if (rgb.length === 3 && rgb.every((v) => Number.isFinite(v))) color = rgb;
      continue;
    }
    const value = parseFloat(tokens[1]);
    const curves = {};
    let current = null;
    let nums = [];
    const flush = () => {
      if (current && nums.length >= 2) {
        const pts = [];
        for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
        if (pts.length) curves[current] = pts;
      }
      nums = [];
    };
    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok === '|') continue;
      if (i > 1 && MYPAINT_INPUTS.has(tok)) {
        flush();
        current = tok;
        continue;
      }
      if (i === 1) continue; // the base value token
      const n = parseFloat(tok);
      if (Number.isFinite(n)) nums.push(n);
    }
    flush();
    settings[name] = { value: Number.isFinite(value) ? value : 0, curves };
  }
  return {
    id: uid(),
    name: (fallbackName || 'MYPAINT BRUSH').replace(/\.myb$/i, '').toUpperCase().slice(0, 24),
    group: null,
    color,
    settings
  };
}

// The RESET target: the settings as imported, or as last saved by the user.
export function rememberSavedSettings(brush) {
  if (brush && !brush.saved) brush.saved = JSON.parse(JSON.stringify(brush.settings));
}

// Auto Bezier: monotone cubic through the control points (no overshoot).
// Not a libmypaint setting: applied by the app, pressure only.
const FLOW_CURVE = { key: 'flow', label: 'FLOW', min: 0, max: 1, def: 0 };

export function evalCurve(nodes, x, smooth = true) {
  const n = nodes.length;
  if (x <= nodes[0][0]) return nodes[0][1];
  if (x >= nodes[n - 1][0]) return nodes[n - 1][1];
  let i = 0;
  while (i < n - 2 && x > nodes[i + 1][0]) i++;
  const [ax, ay] = nodes[i], [bx, by] = nodes[i + 1];
  const h = bx - ax || 1e-6;
  const t = (x - ax) / h;
  if (!smooth || n < 3) return ay + (by - ay) * t;
  const slope = (k) => (nodes[k + 1][1] - nodes[k][1]) / (nodes[k + 1][0] - nodes[k][0] || 1e-6);
  const tangent = (k) => {
    if (k === 0) return slope(0);
    if (k === n - 1) return slope(n - 2);
    const a = slope(k - 1), b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * ay + (t3 - 2 * t2 + t) * h * tangent(i) +
    (-2 * t3 + 3 * t2) * by + (t3 - t2) * h * tangent(i + 1);
}

// libmypaint curves are straight segments (64 points at most), so sample the
// same B-spline the editor draws.
export function sampleAutoBezier(nodes) {
  const n = nodes.length - 1;
  if (n < 2) return nodes.map((p) => [p[0], p[1]]);
  const x0 = nodes[0][0], x1 = nodes[n][0];
  return Array.from({ length: 64 }, (_, i) => {
    const x = i === 63 ? x1 : x0 + ((x1 - x0) * i) / 63;
    return [x, bezEval(nodes, x)];
  });
}

export function cloneMyPaintBrush(brush) {
  if (!brush) return null;
  const copy = JSON.parse(JSON.stringify(brush));
  delete copy._stamp;
  delete copy._live;
  copy.id = uid();
  return copy;
}

export function getMyPaintSetting(brush, key, fallback = 0) {
  const s = brush?.settings?.[key];
  return s && Number.isFinite(s.value) ? s.value : fallback;
}

// ------------------------------------------------------- built-in brushes
function mybSample(name, body) {
  return parseMyb(body, name);
}

export function defaultMyPaintBrushes() {
  const brushes = [
    mybSample('MyPaint Basic', `
radius_logarithmic 2.3 | pressure 0.0 0.0 0.5 0.9 1.0 1.0
hardness 0.8 | pressure 0.0 0.0 1.0 1.0
hardness_dynamics 0.0 |
dabs_per_actual_radius 1.2 |
dabs_per_current_radius 2.0 |
radius_by_random 0.0 |
opacity 0.9 | pressure 0.0 0.0 1.0 1.0
opacity_by_random 0.0 |
flow 0.7 |
slow_tracking 0.0 |
elliptical_dab_ratio 1.0 |
elliptical_dab_angle 0.0 |
smudge 0.0 |
eraser 0.0 |
color 0.45 0.22 0.12
`),
    mybSample('MyPaint Marker', `
radius_logarithmic 1.9 | pressure 0.0 0.35 0.5 0.85 1.0 1.0
hardness 0.98 |
dabs_per_actual_radius 2.4 |
dabs_per_current_radius 3.0 |
radius_by_random 0.02 |
opacity 0.85 |
opacity_by_random 0.03 |
flow 0.9 |
elliptical_dab_ratio 1.0 |
elliptical_dab_angle 0.0 |
smudge 0.0 |
eraser 0.0 |
color 0.15 0.15 0.55
`),
    mybSample('MyPaint Calligraphy', `
radius_logarithmic 2.6 | pressure 0.0 0.1 0.6 0.95 1.0 1.0
hardness 0.9 |
dabs_per_actual_radius 1.6 |
dabs_per_current_radius 2.0 |
radius_by_random 0.05 |
opacity 0.95 |
flow 0.8 |
elliptical_dab_ratio 3.0 |
elliptical_dab_angle 45.0 | direction 0.0 0.0 1.0 1.0
smudge 0.1 |
eraser 0.0 |
color 0.12 0.12 0.12
`)
  ];
  brushes.forEach((b) => { b.group = 'DEFAULT'; });
  return brushes;
}

// ------------------------------------------------------------------ store
export class MyPaintBrushStore {
  constructor() {
    this.brushes = [];
    this.activeIndex = -1;
    this.tab = 'regular'; // 'regular' | 'mypaint'
    this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.brushes) && parsed.brushes.length) {
          this.brushes = parsed.brushes.filter((b) => b && b.settings);
          this.activeIndex = Number.isFinite(parsed.activeIndex) ? parsed.activeIndex : -1;
          this.tab = parsed.tab === 'mypaint' ? 'mypaint' : 'regular';
        }
      }
    } catch (_) {}
    if (!this.brushes.length) {
      this.brushes = defaultMyPaintBrushes();
      this.activeIndex = 0;
      this.save();
    }
    if (this.activeIndex < 0 || this.activeIndex >= this.brushes.length) {
      this.activeIndex = this.brushes.length ? 0 : -1;
    }
  }

  save() {
    try {
      const brushes = this.brushes.map((b) => {
        // 2nd-toolbar values are session-only: never persisted with the brush.
        const { _stamp, _live, toolbar, ...rest } = b;
        return rest;
      });
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        brushes,
        activeIndex: this.activeIndex,
        tab: this.tab
      }));
    } catch (_) {}
  }
}

let stampVersion = 0;

function kritaStamp(brush) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const tip = brush.krita.tip;
  const px = tip && tipPixels(tip);
  if (px) {
    const img = new ImageData(tip.w, tip.h);
    for (let i = 0; i < tip.w * tip.h; i++) {
      const p = i * tip.n;
      img.data.set(tip.n === 2 ? [px[p], px[p], px[p], px[p + 1]] : px.subarray(p, p + 4), i * 4);
    }
    const t = document.createElement('canvas');
    t.width = tip.w;
    t.height = tip.h;
    t.getContext('2d').putImageData(img, 0, 0);
    const s = 128 / Math.max(tip.w, tip.h);
    ctx.drawImage(t, 64 - (tip.w * s) / 2, 64 - (tip.h * s) / 2, tip.w * s, tip.h * s);
  } else {
    ctx.beginPath();
    ctx.arc(64, 64, 60, 0, 7);
    ctx.fill();
  }
  c._tipVersion = ++stampVersion;
  return c;
}

// ------------------------------------------------------------- stamp/params
function getBrushGradient(brush) {
  if (brush && brush.gradient) {
    return brush.gradient;
  }
  const type = getMyPaintSetting(brush, 'gradient_type', 0);
  if (!type) return null;
  const colors = [];
  const stops = [];
  for (let i = 1; i <= 5; i++) {
    const c = getMyPaintSetting(brush, `gradient_color${i}`, null);
    const s = getMyPaintSetting(brush, `gradient_stop${i}`, null);
    if (c !== null) {
      colors.push(typeof c === 'number' ? '#' + Math.floor(c).toString(16).padStart(6, '0') : String(c));
    }
    if (s !== null) stops.push(s);
  }
  return colors.length >= 2 ? { type, colors, stops } : null;
}

function hexToCanvasColor(hex) {
  if (!hex || typeof hex !== 'string') return 'rgba(0,0,0,1)';
  // hex can be "#RRGGBB", "RRGGBB", or already rgba()
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) return hex;
  let h = hex.startsWith('#') ? hex.slice(1) : hex;
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (h.length !== 6) return 'rgba(0,0,0,1)';
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},1)`;
}

export function buildMyPaintStamp(brush) {
  if (brush?.krita) return kritaStamp(brush);
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const hardness = clamp(getMyPaintSetting(brush, 'hardness', 0.8), 0, 1);
  // libmypaint spec: elliptical_dab_ratio >= 1 (1 = round dab), angle in degrees.
  const ratio = clamp(getMyPaintSetting(brush, 'elliptical_dab_ratio', 1), 1, 10);
  const angleDeg = getMyPaintSetting(brush, 'elliptical_dab_angle', 90);
  const rad = (angleDeg * Math.PI) / 180;

  ctx.save();
  ctx.translate(64, 64);
  const graded = gradientOn(brush);
  ctx.rotate(graded ? (gradientAngle(angleDeg, brush.tipFlip) * Math.PI) / 180 : rad);
  ctx.scale(1, 1 / ratio);

  // Get gradient settings
  const gradient = getBrushGradient(brush);
  let grad;
  if (graded && gradient.colors && gradient.colors.length >= 2) {
    const colors = gradient.colors.map(hexToCanvasColor);
    const stops = gradient.stops && gradient.stops.length >= colors.length
      ? gradient.stops.slice(0, colors.length)
      : colors.map((_, i) => i / Math.max(1, colors.length - 1));
    
    if (gradient.type === 1) { // linear left->right (in rotated/scaled space)
      grad = ctx.createLinearGradient(-62, 0, 62, 0);
    } else { // radial center->outwards (default, type 2)
      grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 62);
    }
    colors.forEach((color, i) => grad.addColorStop(stops[i], color));
  } else {
    // Default radial gradient (current behavior)
    grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 62);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(Math.max(0.001, hardness * 0.85), 'rgba(0,0,0,1)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
  }

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  c._tipVersion = ++stampVersion; // new number, so previews redraw
  // A gradient stamp always keeps its own colours, greys included.
  if (graded) c._colorCheck = { ver: c._tipVersion, value: true };
  return c;
}

export function myPaintEngineParams(brush) {
  const g = (k, d) => getMyPaintSetting(brush, k, d);
  const dabs = Math.max(0.2, g('dabs_per_actual_radius', 1));
  return {
    // MyPaint radius is logarithmic: radius_px = exp(radius_logarithmic).
    size: clamp(2 * Math.exp(g('radius_logarithmic', 2.0)), 2, 400),
    opacity: clamp(g('opaque', g('opacity', 0.9)), 0, 2),
    flow: clamp(g('flow', 0.8), 0, 1),
    spacing: clamp(0.25 / dabs, 0.02, 0.5),
    jitterSize: clamp(g('radius_by_random', 0), 0, 1),
    smudge: clamp(g('smudge', 0), 0, 1),
    eraser: g('eraser', 0) > 0.5
  };
}

// ---------------------------------------------------------- settings popup
// All libmypaint 1.6.1 settings (from vendored brushsettings.json), except
// color_h/s/v which are driven live by the app colour picker (by design).
const HIDDEN_FIELDS = new Set([
  'paint_mode', 'posterize', 'posterize_num',
  'gradient_type', 'gradient_color1', 'gradient_color2', 'gradient_color3', 'gradient_color4', 'gradient_color5',
  'gradient_stop1', 'gradient_stop2', 'gradient_stop3', 'gradient_stop4', 'gradient_stop5'
]);
const SETTING_FIELDS = [
  { key: 'opaque', label: 'OPACITY', min: 0.0, max: 2.0, step: 0.01, def: 1.0 },
  { key: 'opaque_multiply', label: 'OPACITY MULTIPLY', min: 0.0, max: 2.0, step: 0.01, def: 0.0 },
  { key: 'opaque_linearize', label: 'OPACITY LINEARIZE', min: 0.0, max: 2.0, step: 0.01, def: 0.9 },
  { key: 'radius_logarithmic', label: 'RADIUS', min: -2.0, max: 6.0, step: 0.04, def: 2.0 },
  { key: 'hardness', label: 'HARDNESS', min: 0.0, max: 1.0, step: 0.005, def: 0.8 },
  { key: 'anti_aliasing', label: 'PIXEL FEATHER', min: 0.0, max: 5.0, step: 0.02, def: 1.0 },
  { key: 'dabs_per_basic_radius', label: 'DABS PER BASIC RADIUS', min: 0.0, max: 200.0, step: 1, def: 0.0 },
  { key: 'dabs_per_actual_radius', label: 'DABS PER ACTUAL RADIUS', min: 0.0, max: 200.0, step: 1, def: 2.0 },
  { key: 'dabs_per_second', label: 'DABS PER SECOND', min: 0.0, max: 200.0, step: 1, def: 0.0 },
  { key: 'radius_by_random', label: 'RADIUS BY RANDOM', min: 0.0, max: 1.5, step: 0.008, def: 0.0 },
  { key: 'speed1_slowness', label: 'FINE SPEED FILTER', min: 0.0, max: 0.2, step: 0.001, def: 0.04 },
  { key: 'speed2_slowness', label: 'GROSS SPEED FILTER', min: 0.0, max: 3.0, step: 0.02, def: 0.8 },
  { key: 'speed1_gamma', label: 'FINE SPEED GAMMA', min: -8.0, max: 8.0, step: 0.08, def: 4.0 },
  { key: 'speed2_gamma', label: 'GROSS SPEED GAMMA', min: -8.0, max: 8.0, step: 0.08, def: 4.0 },
  { key: 'offset_by_random', label: 'JITTER', min: 0.0, max: 25.0, step: 0.1, def: 0.0 },
  { key: 'offset_by_speed', label: 'OFFSET BY SPEED', min: -3.0, max: 3.0, step: 0.03, def: 0.0 },
  { key: 'offset_by_speed_slowness', label: 'OFFSET BY SPEED FILTER', min: 0.0, max: 15.0, step: 0.08, def: 1.0 },
  { key: 'slow_tracking', label: 'SLOW POSITION TRACKING', min: 0.0, max: 10.0, step: 0.05, def: 0.0 },
  { key: 'slow_tracking_per_dab', label: 'SLOW TRACKING PER DAB', min: 0.0, max: 10.0, step: 0.05, def: 0.0 },
  { key: 'tracking_noise', label: 'TRACKING NOISE', min: 0.0, max: 12.0, step: 0.06, def: 0.0 },
  { key: 'restore_color', label: 'SAVE COLOR', min: 0.0, max: 1.0, step: 0.005, def: 0.0 },
  { key: 'change_color_h', label: 'CHANGE COLOR HUE', min: -2.0, max: 2.0, step: 0.02, def: 0.0 },
  { key: 'change_color_l', label: 'CHANGE COLOR LIGHTNESS (HSL)', min: -2.0, max: 2.0, step: 0.02, def: 0.0 },
  { key: 'change_color_hsl_s', label: 'CHANGE COLOR SATUR. (HSL)', min: -2.0, max: 2.0, step: 0.02, def: 0.0 },
  { key: 'change_color_v', label: 'CHANGE COLOR VALUE (HSV)', min: -2.0, max: 2.0, step: 0.02, def: 0.0 },
  { key: 'change_color_hsv_s', label: 'CHANGE COLOR SATUR. (HSV)', min: -2.0, max: 2.0, step: 0.02, def: 0.0 },
  { key: 'smudge', label: 'SMUDGE', min: 0.0, max: 1.0, step: 0.005, def: 0.0 },
  { key: 'smudge_length', label: 'SMUDGE LENGTH', min: 0.0, max: 1.0, step: 0.005, def: 0.5 },
  { key: 'smudge_radius_log', label: 'SMUDGE RADIUS', min: -1.6, max: 1.6, step: 0.02, def: 0.0 },
  { key: 'eraser', label: 'ERASER', min: 0.0, max: 1.0, step: 0.005, def: 0.0 },
  { key: 'stroke_threshold', label: 'STROKE THRESHOLD', min: 0.0, max: 0.5, step: 0.002, def: 0.0 },
  { key: 'stroke_duration_logarithmic', label: 'STROKE DURATION', min: -1.0, max: 14.0, step: 0.08, def: 4.0 },
  { key: 'stroke_holdtime', label: 'STROKE HOLD TIME', min: 0.0, max: 10.0, step: 0.05, def: 0.0 },
  { key: 'custom_input', label: 'CUSTOM INPUT', min: -5.0, max: 5.0, step: 0.05, def: 0.0 },
  { key: 'custom_input_slowness', label: 'CUSTOM INPUT FILTER', min: 0.0, max: 10.0, step: 0.05, def: 0.0 },
  { key: 'elliptical_dab_ratio', label: 'ELLIPTICAL DAB: RATIO', min: 1.0, max: 10.0, step: 0.04, def: 1.0 },
  { key: 'elliptical_dab_angle', label: 'ELLIPTICAL DAB: ANGLE', min: 0.0, max: 180.0, step: 0.9, def: 90.0 },
  { key: 'direction_filter', label: 'DIRECTION FILTER', min: 0.0, max: 10.0, step: 0.05, def: 2.0 },
  { key: 'lock_alpha', label: 'LOCK ALPHA', min: 0.0, max: 1.0, step: 0.005, def: 0.0 },
  { key: 'colorize', label: 'COLORIZE', min: 0.0, max: 1.0, step: 0.005, def: 0.0 },
  { key: 'snap_to_pixel', label: 'SNAP TO PIXEL', min: 0.0, max: 1.0, step: 0.005, def: 0.0 },
  { key: 'pressure_gain_log', label: 'PRESSURE GAIN', min: -1.8, max: 1.8, step: 0.02, def: 0.0 },
  { key: 'gridmap_scale', label: 'GRIDMAP SCALE', min: -10.0, max: 10.0, step: 0.1, def: 0.0 },
  { key: 'gridmap_scale_x', label: 'GRIDMAP SCALE X', min: 0.0, max: 10.0, step: 0.05, def: 1.0 },
  { key: 'gridmap_scale_y', label: 'GRIDMAP SCALE Y', min: 0.0, max: 10.0, step: 0.05, def: 1.0 },
  { key: 'smudge_length_log', label: 'SMUDGE LENGTH MULTIPLIER', min: 0.0, max: 20.0, step: 0.1, def: 0.0 },
  { key: 'smudge_bucket', label: 'SMUDGE BUCKET', min: 0.0, max: 255.0, step: 1, def: 0.0 },
  { key: 'smudge_transparency', label: 'SMUDGE TRANSPARENCY', min: -1.0, max: 1.0, step: 0.01, def: 0.0 },
  { key: 'offset_y', label: 'OFFSET Y', min: -40.0, max: 40.0, step: 0.4, def: 0.0 },
  { key: 'offset_x', label: 'OFFSET X', min: -40.0, max: 40.0, step: 0.4, def: 0.0 },
  { key: 'offset_angle', label: 'ANGULAR OFFSET: DIRECTION', min: -40.0, max: 40.0, step: 0.4, def: 0.0 },
  { key: 'offset_angle_asc', label: 'ANGULAR OFFSET: ASCENSION', min: -40.0, max: 40.0, step: 0.4, def: 0.0 },
  { key: 'offset_angle_view', label: 'ANGULAR OFFSET: VIEW', min: -40.0, max: 40.0, step: 0.4, def: 0.0 },
  { key: 'offset_angle_2', label: 'ANGULAR OFFSET MIRRORED: DIRECTION', min: 0.0, max: 40.0, step: 0.2, def: 0.0 },
  { key: 'offset_angle_2_asc', label: 'ANGULAR OFFSET MIRRORED: ASCENSION', min: 0.0, max: 40.0, step: 0.2, def: 0.0 },
  { key: 'offset_angle_2_view', label: 'ANGULAR OFFSET MIRRORED: VIEW', min: 0.0, max: 40.0, step: 0.2, def: 0.0 },
  { key: 'offset_angle_adj', label: 'ANGULAR OFFSETS ADJUSTMENT', min: -180.0, max: 180.0, step: 2, def: 0.0 },
  { key: 'offset_multiplier', label: 'OFFSETS MULTIPLIER', min: -2.0, max: 3.0, step: 0.02, def: 0.0 },
  { key: 'posterize', label: 'POSTERIZE', min: 0.0, max: 1.0, step: 0.005, def: 0.0 },
  { key: 'posterize_num', label: 'POSTERIZATION LEVELS', min: 0.01, max: 1.28, step: 0.006, def: 0.05 },
  { key: 'paint_mode', label: 'PIGMENT', min: 0.0, max: 1.0, step: 0.005, def: 1.0 },
  { key: 'gradient_type', label: 'GRADIENT TYPE', min: 0, max: 2, step: 1, def: 0 },
  { key: 'gradient_color1', label: 'GRADIENT COLOR 1', min: 0, max: 16777215, step: 1, def: 0 },
  { key: 'gradient_color2', label: 'GRADIENT COLOR 2', min: 0, max: 16777215, step: 1, def: 0 },
  { key: 'gradient_color3', label: 'GRADIENT COLOR 3', min: 0, max: 16777215, step: 1, def: 0 },
  { key: 'gradient_color4', label: 'GRADIENT COLOR 4', min: 0, max: 16777215, step: 1, def: 0 },
  { key: 'gradient_color5', label: 'GRADIENT COLOR 5', min: 0, max: 16777215, step: 1, def: 0 },
  { key: 'gradient_stop1', label: 'GRADIENT STOP 1', min: 0, max: 1, step: 0.01, def: 0 },
  { key: 'gradient_stop2', label: 'GRADIENT STOP 2', min: 0, max: 1, step: 0.01, def: 0.5 },
  { key: 'gradient_stop3', label: 'GRADIENT STOP 3', min: 0, max: 1, step: 0.01, def: 1 },
  { key: 'gradient_stop4', label: 'GRADIENT STOP 4', min: 0, max: 1, step: 0.01, def: 0 },
  { key: 'gradient_stop5', label: 'GRADIENT STOP 5', min: 0, max: 1, step: 0.01, def: 1 },
];

function formatSettingValue(field, v) {
  if (field.key === 'radius_logarithmic') return `${Math.round(2 * Math.exp(v))}px`;
  if (field.key === 'elliptical_dab_angle') return `${Math.round(v)}°`;
  if (field.key === 'posterize_num') return `${Math.round(v * 100)} levels`;
  if (field.key.startsWith('opaque') || (field.min >= 0 && field.max <= 1)) return `${Math.round(v * 100)}%`;
  return Number(v.toFixed(2)).toString();
}

const CURVE_INPUT_RANGES = {
  pressure: [0, 1], speed1: [0, 4], speed2: [0, 4], random: [0, 1],
  stroke: [0, 1], direction: [0, 180], direction_angle: [0, 360],
  attack_angle: [-180, 180], tilt_declination: [0, 90],
  tilt_ascension: [-180, 180], tilt_declinationx: [-90, 90],
  tilt_declinationy: [-90, 90], tilt_azimuth: [-180, 180],
  custom: [-10, 10], custom_angle: [0, 360], gridmap_x: [0, 256],
  gridmap_y: [0, 256], viewzoom: [-2.77, 4.15], barrel_rotation: [-180, 180],
  brush_radius: [-2, 6]
};

export class MyPaintSettingsUi {
  constructor(app) {
    this.app = app;
    this._initialized = false;
    this._rows = new Map();
  }

  init() {
    if (this._initialized) return;
    const panel = document.getElementById('panel-mypaint-settings');
    if (!panel) return;
    this._initialized = true;

    const closeBtn = document.getElementById('btn-close-mypaint-settings');
    if (closeBtn) closeBtn.onclick = () => panel.classList.add('hidden');
    this.app._makeDraggable?.(panel, document.getElementById('handle-mypaint-settings'));

    const rowsBox = document.getElementById('mypaint-settings-rows');
    if (rowsBox) {
      // Foldable sections (Pattern-window category style), curves on top.
      const sectionOf = (key) => {
        if (key.startsWith('opaque') || key === 'lock_alpha') return ['OPACITY & ALPHA', 'mypaint-cat-opacity'];
        if (key.startsWith('smudge') || key === 'eraser') return ['SMUDGE & ERASER', 'mypaint-cat-smudge'];
        if (key.startsWith('offset') || key === 'offset_multiplier') return ['OFFSETS & JITTER', 'mypaint-cat-offsets'];
        if (key.startsWith('gridmap')) return ['GRIDMAP', 'mypaint-cat-gridmap'];
        if (key.startsWith('change_color') || key === 'restore_color' || key === 'colorize' || key.startsWith('posterize') || key === 'paint_mode') return ['COLOUR DYNAMICS', 'mypaint-cat-colour'];
        if (key.startsWith('speed') || key.startsWith('slow') || key === 'tracking_noise' || key === 'direction_filter' || key === 'pressure_gain_log' || key.startsWith('stroke_') || key.startsWith('custom_input')) return ['SPEED & TRACKING', 'mypaint-cat-speed'];
        return ['RADIUS & DABS', 'mypaint-cat-radius'];
      };
      const sectionOrder = ['OPACITY & ALPHA', 'RADIUS & DABS', 'SPEED & TRACKING', 'OFFSETS & JITTER', 'SMUDGE & ERASER', 'COLOUR DYNAMICS', 'GRIDMAP'];
      let collapsedMap = {};
      try { collapsedMap = JSON.parse(localStorage.getItem('brute_mypaint_cat_collapsed') || '{}'); } catch (_) {}
      const sectionContent = new Map();
      const saveCollapsed = () => {
        try { localStorage.setItem('brute_mypaint_cat_collapsed', JSON.stringify(collapsedMap)); } catch (_) {}
      };
      const makeSection = (title, id) => {
        const sec = document.createElement('div');
        sec.className = 'settings-category';
        sec.id = id;
        const head = document.createElement('div');
        head.className = 'category-header';
        const label = document.createElement('span');
        label.textContent = title;
        head.appendChild(label);
        const content = document.createElement('div');
        content.className = 'category-content';
        sec.append(head, content);
        if (collapsedMap[id]) sec.classList.add('category-collapsed');
        head.onclick = () => {
          sec.classList.toggle('category-collapsed');
          collapsedMap[id] = sec.classList.contains('category-collapsed');
          saveCollapsed();
        };
        rowsBox.appendChild(sec);
        return content;
      };
      sectionOrder.forEach((title) => {
        const id = sectionOf(SETTING_FIELDS.find((f) => sectionOf(f.key)[0] === title)?.key || '')[1];
        sectionContent.set(title, makeSection(title, id));
      });

      SETTING_FIELDS.forEach((field) => {
        if (HIDDEN_FIELDS.has(field.key)) return;
        const row = document.createElement('div');
        row.className = 'settings-group';
        row.style.marginBottom = '6px';
        const head = document.createElement('div');
        head.style.display = 'flex';
        head.style.justifyContent = 'space-between';
        // Curve button left of the slider name: opens this setting's
        // input-curve popup window.
        const curveBtn = document.createElement('button');
        curveBtn.type = 'button';
        curveBtn.className = 'myb-curve-btn';
        curveBtn.title = `Input curves for ${field.label}`;
        curveBtn.textContent = '⌒';
        curveBtn.onclick = (e) => { e.stopPropagation(); this.openCurvePopup(field.key); };
        const name = document.createElement('span');
        name.style.fontSize = '8px';
        name.style.fontWeight = '900';
        name.textContent = field.label;
        const nameWrap = document.createElement('span');
        nameWrap.style.display = 'inline-flex';
        nameWrap.style.alignItems = 'center';
        nameWrap.style.gap = '3px';
        nameWrap.append(curveBtn, name);
        head.appendChild(nameWrap);
        const val = document.createElement('span');
        val.style.fontSize = '9px';
        val.style.fontWeight = '900';
        head.appendChild(val);
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.className = 'brutal-range';
        slider.min = String(field.min);
        slider.max = String(field.max);
        slider.step = String(field.step);
        slider.style.width = '100%';
        slider.addEventListener('input', () => this._onFieldInput(field, parseFloat(slider.value), val));
        row.append(head, slider);
        const [secTitle] = sectionOf(field.key);
        (sectionContent.get(secTitle) || rowsBox).appendChild(row);
        this._rows.set(field.key, { slider, val, field, curveBtn });
      });

      // FLOW: the same value as the toolbar slider, kept with the brush.
      const flowRow = document.createElement('div');
      flowRow.className = 'settings-group';
      flowRow.style.cssText = 'margin-bottom:6px;font-size:8px;font-weight:900';
      flowRow.innerHTML = '<div style="display:flex;justify-content:space-between"><span>FLOW</span><span></span></div><input type="range" class="brutal-range" min="0" max="100" step="1" style="width:100%" aria-label="Flow">';
      const flowText = flowRow.firstChild.lastChild, flow = flowRow.lastChild;
      const flowCurveBtn = document.createElement('button');
      flowCurveBtn.type = 'button';
      flowCurveBtn.className = 'myb-curve-btn';
      flowCurveBtn.title = 'Input curves for FLOW';
      flowCurveBtn.textContent = '⌒';
      flowCurveBtn.onclick = (e) => { e.stopPropagation(); this.openCurvePopup('flow'); };
      flowRow.firstChild.firstChild.prepend(flowCurveBtn, ' ');
      const showFlow = () => {
        const own = this._activeBrush()?.settings?.flow;
        flowCurveBtn.classList.toggle('has-curve', !!(own?.nodes?.pressure || own?.curves?.pressure));
        flow.value = String(Math.round((this.app.engine?.brush?.flow ?? 0.8) * 100));
        flowText.textContent = `${flow.value}%`;
      };
      flow.addEventListener('input', () => {
        const brush = this._activeBrush();
        const toolbar = document.getElementById('brush-flow');
        if (!brush || !toolbar) return;
        flowText.textContent = `${flow.value}%`;
        toolbar.value = flow.value;
        toolbar.dispatchEvent(new Event('input'));
        this._setSetting(brush, 'flow', flow.value / 100);
        this.app.tipManager?.myPaintStore?.save?.();
      });
      this._showFlow = showFlow;
      showFlow();
      sectionContent.get('OPACITY & ALPHA')?.appendChild(flowRow);

      // ---------------------------------------------------------- GRADIENT
      // Tip gradient, edited in its own window (gradientEditor.js).
      const gradContent = makeSection('GRADIENT', 'mypaint-cat-gradient');
      const gradLabel = document.createElement('label');
      gradLabel.className = 'gp-row';
      gradLabel.textContent = 'USE GRADIENT ';
      const gradChk = document.createElement('input');
      gradChk.type = 'checkbox';
      gradChk.checked = gradientOn(this._activeBrush());
      gradLabel.appendChild(gradChk);
      this._gradChk = gradChk;
      const setGradient = (brush, gradient) => {
        brush.gradient = gradient;
        delete brush._stamp;
        this._apply(brush);
        gradChk.checked = gradientOn(brush);
      };
      gradChk.onchange = () => {
        const brush = this._activeBrush();
        if (brush) setGradient(brush, compile({ ...load(brush.gradient), on: gradChk.checked }));
      };
      gradContent.appendChild(gradLabel);
      const gradBtn = document.createElement('button');
      gradBtn.type = 'button';
      gradBtn.className = 'brutal-btn';
      gradBtn.style.width = '100%';
      gradBtn.textContent = 'EDIT GRADIENT';
      gradBtn.onclick = () => {
        const brush = this._activeBrush();
        if (brush) openGradientEditor(this.app, getBrushGradient(brush), (g) => setGradient(brush, g));
      };
      gradContent.appendChild(gradBtn);
    }

    const eraserChk = document.getElementById('mypaint-eraser-chk');
    if (eraserChk) {
      eraserChk.addEventListener('change', () => {
        const brush = this._activeBrush();
        if (!brush) return;
        this._setSetting(brush, 'eraser', eraserChk.checked ? 1 : 0);
        this._apply(brush);
      });
    }
  }

  _fieldByKey(key) {
    if (key === 'flow') return FLOW_CURVE;
    return SETTING_FIELDS.find((f) => f.key === key) || null;
  }

  _curveInputRange(inputName, pts) {
    let [lo, hi] = CURVE_INPUT_RANGES[inputName] || [0, 1];
    (pts || []).forEach((pt) => { lo = Math.min(lo, pt[0]); hi = Math.max(hi, pt[0]); });
    if (hi - lo < 0.001) hi = lo + 1;
    return [lo, hi];
  }

  // Popup curve editor state for one setting + input.
  // Points are CSP-style [x, y, hx, hy]: a position plus a control-hull
  // handle offset. Handles persist under entry.handles; the plain [x, y]
  // projection goes to entry.nodes and the sampled polyline to curves
  // (what libmypaint consumes).
  _popupCurveState(fieldKey, inputName) {
    const brush = this._activeBrush();
    const field = this._fieldByKey(fieldKey);
    if (!brush || !field || !inputName) return null;
    const entry = brush.settings[field.key];
    const handles = entry?.handles?.[inputName];
    const edited = entry?.nodes?.[inputName];
    const own = entry?.curves?.[inputName];
    let points = null;
    if (handles && handles.length > 1) points = handles.map((p) => [...p]);
    else if (edited && edited.length > 1) points = edited.map((p) => [p[0], p[1], 0, 0]);
    else if (own && own.length > 1) points = own.map((p) => [p[0], p[1], 0, 0]);
    const [x0, x1] = this._curveInputRange(inputName, points);
    if (!points) points = [[x0, 0, 0, 0], [x1, 0, 0, 0]];
    // Curve values are offsets added to the setting, so zero is mid-height.
    let span = field.max - field.min;
    points.forEach((p) => { span = Math.max(span, Math.abs(p[1])); });
    return { brush, field, inputName, points, x0, x1, span };
  }

  _storeCurve(st) {
    const { brush, field, inputName, points } = st;
    rememberSavedSettings(brush);
    if (!brush.settings[field.key]) brush.settings[field.key] = { value: field.def, curves: {} };
    const entry = brush.settings[field.key];
    entry.curves = entry.curves || {};
    entry.nodes = entry.nodes || {};
    entry.handles = entry.handles || {};
    entry.handles[inputName] = points.map((p) => [p[0], p[1], p[2] || 0, p[3] || 0]);
    entry.nodes[inputName] = points.map((p) => [p[0], p[1]]);
    entry.curves[inputName] = sampleAutoBezier(points.map((p) => [p[0], p[1]]));
    delete brush._stamp;
    this._apply(brush);
    this._syncCurveButtons();
  }

  // The input names offered for a setting.
  _curveInputNames(fieldKey, brush) {
    const field = this._fieldByKey(fieldKey);
    const curves = (brush && field && brush.settings[field.key]?.curves) || {};
    if (field?.key === 'flow') return ['pressure'];
    const common = ['pressure', 'speed1', 'speed2', 'random', 'stroke', 'direction', 'tilt_declination', 'custom'];
    return Array.from(new Set([...common, ...Object.keys(curves)]));
  }

  // Popup curve window for one setting: input select, CSP-style canvas with
  // draggable control-hull handles, RESET. Replaces the old foldable
  // INPUT CURVES section.
  openCurvePopup(fieldKey) {
    const brush = this._activeBrush();
    const field = this._fieldByKey(fieldKey);
    if (!brush || !field) return;
    let popup = document.getElementById('mypaint-curve-popup');
    if (popup) popup.remove();
    popup = document.createElement('div');
    popup.id = 'mypaint-curve-popup';
    popup.className = 'ui-panel';
    popup.style.cssText = 'width: 300px; max-width: 92vw; left: 50%; top: 50%; transform: translate(-50%, -50%);'
      + ' z-index: 10010; box-shadow: 10px 10px 0 0 #000; overflow: hidden; display: flex; flex-direction: column;';
    const handle = document.createElement('div');
    handle.className = 'panel-handle';
    const title = document.createElement('span');
    title.className = 'panel-title';
    title.textContent = `CURVE · ${field.label}`;
    handle.appendChild(title);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mini-btn';
    closeBtn.textContent = 'X';
    closeBtn.onclick = () => popup.remove();
    handle.appendChild(closeBtn);
    const content = document.createElement('div');
    content.className = 'panel-content';
    content.style.cssText = 'padding: 8px; display: flex; flex-direction: column; gap: 4px;';
    const inputSel = document.createElement('select');
    inputSel.style.cssText = 'border: 2px solid #000; font-family: inherit; font-size: 10px; width: 100%;';
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    canvas.style.cssText = 'width: 100%; aspect-ratio: 1 / 1; touch-action: none; border: 2px solid #000;';
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display: flex; gap: 4px;';
    const btnReset = document.createElement('button');
    btnReset.type = 'button';
    btnReset.className = 'mini-btn';
    btnReset.style.cssText = 'flex: 1; font-size: 8px;';
    btnReset.textContent = 'RESET';
    btnRow.appendChild(btnReset);
    content.append(inputSel, canvas, btnRow);
    popup.append(handle, content);
    document.body.appendChild(popup);
    this.app._makeDraggable?.(popup, handle);

    // Normalised (0..1 canvas) <-> curve-space mapping. y is flipped and
    // curve values are offsets around mid-height (0 line = setting value).
    const normPoints = (st) => st.points.map((p) => [
      (p[0] - st.x0) / (st.x1 - st.x0),
      0.5 - p[1] / (2 * st.span),
      (p[2] || 0) / (st.x1 - st.x0),
      -(p[3] || 0) / (2 * st.span)
    ]);
    const toPx = (st, p) => [
      ((p[0] - st.x0) / (st.x1 - st.x0)) * 256,
      (0.5 - p[1] / (2 * st.span)) * 256
    ];

    const draw = () => {
      const st = this._popupCurveState(fieldKey, inputSel.value || 'pressure');
      const ctx = canvas.getContext('2d');
      const css = getComputedStyle(document.documentElement);
      const themed = (n, f) => css.getPropertyValue(n).trim() || f;
      const W = 256, H = 256;
      ctx.fillStyle = themed('--win-bg', '#333333');
      ctx.fillRect(0, 0, W, H);
      ctx.lineWidth = 1;
      for (let i = 0; i <= 8; i++) {
        ctx.strokeStyle = i === 4 ? themed('--win-fg-dim', '#a1a1aa') : themed('--win-border', '#5a5a5a');
        const x = Math.min(W - 0.5, Math.round((W / 8) * i) + 0.5);
        const y = Math.min(H - 0.5, Math.round((H / 8) * i) + 0.5);
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }
      if (!st) return;
      // control hull under the curve
      ctx.strokeStyle = '#8f8fff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      st.points.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...toPx(st, p)));
      ctx.stroke();
      // curve through the Bézier handles
      const norm = normPoints(st);
      ctx.strokeStyle = accent('#0071BD');
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i <= 128; i++) {
        const y01 = bezEval(norm, i / 128);
        const px = (i / 128) * W;
        const py = (1 - y01) * H;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.stroke();
      // edit points
      st.points.forEach((p) => {
        const [px, py] = toPx(st, p);
        ctx.fillStyle = accent('#F15B85');
        ctx.strokeStyle = themed('--win-fg', '#e8e8e8');
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(px - 3.5, py - 3.5, 7, 7);
        ctx.fill(); ctx.stroke();
      });
    };

    const refreshInputs = () => {
      const b = this._activeBrush();
      const names = this._curveInputNames(fieldKey, b);
      const prev = inputSel.value;
      const curves = (b && field && b.settings[field.key]?.curves) || {};
      inputSel.innerHTML = '';
      names.forEach((n) => {
        const o = document.createElement('option');
        o.value = n;
        o.textContent = curves[n] ? `\u25cf ${n}` : n;
        inputSel.appendChild(o);
      });
      inputSel.value = names.includes(prev) ? prev : 'pressure';
      draw();
    };

    btnReset.onclick = () => {
      const st = this._popupCurveState(fieldKey, inputSel.value);
      if (!st) return;
      const entry = st.brush.settings[st.field.key];
      if (!entry) return;
      rememberSavedSettings(st.brush);
      delete entry.curves?.[st.inputName];
      delete entry.nodes?.[st.inputName];
      delete entry.handles?.[st.inputName];
      delete st.brush._stamp;
      this._apply(st.brush);
      refreshInputs();
    };

    let drag = null; // { inputName, st, idx, handle, outside, moved }
    const at = (ev) => {
      const r = canvas.getBoundingClientRect();
      return { nx: (ev.clientX - r.left) / r.width, ny: (ev.clientY - r.top) / r.height, r };
    };
    canvas.addEventListener('pointerdown', (e) => {
      const inputName = inputSel.value || 'pressure';
      const st = this._popupCurveState(fieldKey, inputName);
      if (!st) return;
      e.preventDefault();
      const { nx, ny } = at(e);
      let idx = -1, best = 0.09;
      {
        st.points.forEach((p, i) => {
          const px = (p[0] - st.x0) / (st.x1 - st.x0);
          const py = 0.5 - p[1] / (2 * st.span);
          const d = Math.hypot(px - nx, py - ny);
          if (d < best) { best = d; idx = i; }
        });
        if (idx < 0 && st.points.length < 32) {
          // tap the curve line to add a point there
          const y01 = bezEval(normPoints(st), Math.max(0, Math.min(1, nx)));
          const py = 1 - y01;
          if (Math.abs(py - ny) > 0.06 || nx <= 0 || nx >= 1) return;
          const addX = st.x0 + nx * (st.x1 - st.x0);
          const addY = (0.5 - y01) * 2 * st.span;
          const at_ = st.points.findIndex((p) => p[0] > addX);
          if (at_ < 1) return;
          const prev = st.points[at_ - 1], next = st.points[at_];
          st.points.splice(at_, 0, [addX, addY, (next[0] - prev[0]) / 6, (next[1] - prev[1]) / 6]);
          drag = { inputName, st, idx: at_, handle: false, moved: true };
        } else if (idx >= 0) {
          drag = { inputName, st, idx, handle: false };
        }
      }
      if (drag) {
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        draw();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      e.preventDefault();
      const { st, idx, handle } = drag;
      const { nx, ny, r } = at(e);
      const last = st.points.length - 1;
      const margin = 24;
      {
        drag.outside = idx > 0 && idx < last &&
          (e.clientX < r.left - margin || e.clientX > r.right + margin ||
            e.clientY < r.top - margin || e.clientY > r.bottom + margin);
        const sx = st.x1 - st.x0;
        const mx = st.x0 + Math.max(0, Math.min(1, nx)) * sx;
        const my = (0.5 - Math.max(0, Math.min(1, ny))) * 2 * st.span;
        const gap = sx * 0.005;
        // End points move up and down only, as in Clip Studio Paint.
        const x = idx === 0 || idx === last ? st.points[idx][0]
          : Math.max(st.points[idx - 1][0] + gap, Math.min(st.points[idx + 1][0] - gap, mx));
        const p = st.points[idx];
        st.points[idx] = [x, my, p[2] || 0, p[3] || 0];
      }
      drag.moved = true;
      draw();
    });

    const end = (e) => {
      if (!drag) return;
      const { st, idx, outside, moved } = drag;
      drag = null;
      if (outside && e.type === 'pointerup') st.points.splice(idx, 1);
      if (moved || outside) this._storeCurve(st);
      refreshInputs();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    inputSel.onchange = () => draw();
    refreshInputs();
    new MutationObserver(() => { if (document.body.contains(popup)) draw(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  _activeBrush() {
    const tm = this.app.tipManager;
    if (!tm || tm.activeBrushKind !== 'mypaint') return null;
    return tm.getActiveMyPaintBrush?.() || null;
  }

  // Highlight the ⌒ buttons of settings that carry input curves.
  _syncCurveButtons() {
    const brush = this._activeBrush();
    this._rows.forEach(({ curveBtn, field }) => {
      if (!curveBtn) return;
      const curves = brush?.settings?.[field.key]?.curves;
      const has = curves && Object.keys(curves).length > 0;
      curveBtn.classList.toggle('has-curve', !!has);
    });
  }

  _setSetting(brush, key, value) {
    rememberSavedSettings(brush);
    if (key === 'radius_logarithmic') {
      // The popup radius and the toolbar SIZE are the same control.
      brush._live = { opacity: 1, flow: 1, ...(brush.toolbar || {}), ...(brush._live || {}), size: Math.round(2 * Math.exp(value)) };
    }
    if (!brush.settings[key]) brush.settings[key] = { value, curves: {} };
    brush.settings[key].value = value;
    delete brush._stamp;
  }

  _onFieldInput(field, rawValue, valEl) {
    const brush = this._activeBrush();
    if (!brush) return;
    const stored = rawValue; // elliptical angle is stored in degrees (libmypaint spec)
    this._setSetting(brush, field.key, stored);
    // A paint_mode input curve overrides the base value in libmypaint's
    // mapping evaluation, which made the PIGMENT slider appear to do
    // nothing on brushes carrying such a curve. Moving the slider clears
    // the curve so the base value (0..1 spectral factor) actually applies.
    if (field.key === 'paint_mode' && brush.settings.paint_mode) {
      brush.settings.paint_mode.curves = {};
    }
    if (valEl) valEl.textContent = formatSettingValue(field, rawValue);
    this._apply(brush);
  }

  _apply(brush) {
    const tm = this.app.tipManager;
    tm?.myPaintStore?.save?.();
    tm?.applyActiveMyPaintBrush?.();
    this.app._status?.(`MYPAINT: ${brush.name}`);
  }

  open() {
    const panel = document.getElementById('panel-mypaint-settings');
    if (!panel) return;
    if (!this._activeBrush()) {
      this.app._status('SELECT A MYPAINT BRUSH FIRST');
      return;
    }
    this.init();
    panel.classList.remove('hidden');
    this.syncUI();
    this.app.clampPanelsToView?.();
  }

  syncUI() {
    const host = this._gradChk?.closest('.panel-content');
    if (host && !this._kritaBtn) {
      this._kritaBtn = document.createElement('button');
      this._kritaBtn.type = 'button';
      this._kritaBtn.className = 'brutal-btn full-width';
      this._kritaBtn.textContent = 'KRITA SETTINGS';
      this._kritaBtn.onclick = () => {
        const brush = this._activeBrush();
        if (brush?.krita) openKritaSettings(brush, () => { delete brush._stamp; this.app.tipManager?.myPaintStore?.save?.(); });
      };
      host.prepend(this._kritaBtn);
    }
    if (this._kritaBtn) this._kritaBtn.style.display = this._activeBrush()?.krita ? '' : 'none';
    this._showFlow?.();
    if (this._gradChk) this._gradChk.checked = gradientOn(this._activeBrush());
    const brush = this._activeBrush();
    const nameEl = document.getElementById('mypaint-settings-name');
    if (nameEl) nameEl.textContent = brush ? brush.name : '—';
    const engineEl = document.getElementById('mypaint-engine-status');
    if (engineEl) {
      engineEl.textContent = this.app._myPaintEngineText ? this.app._myPaintEngineText() : 'ENGINE: —';
    }
    if (!brush) return;
    SETTING_FIELDS.forEach((field) => {
      if (HIDDEN_FIELDS.has(field.key)) return;
      const refs = this._rows.get(field.key);
      if (!refs) return;
      const display = getMyPaintSetting(brush, field.key, field.def);
      refs.slider.value = String(clamp(display, field.min, field.max));
      refs.val.textContent = formatSettingValue(field, clamp(display, field.min, field.max));
    });
    const eraserChk = document.getElementById('mypaint-eraser-chk');
    if (eraserChk) eraserChk.checked = getMyPaintSetting(brush, 'eraser', 0) > 0.5;
    try { this._syncCurveButtons?.(); } catch (_) {}
  }
}

// --------------------------------------------------------------- zip packs
// MyPaint brush packs ship as .zip archives full of .myb files. Minimal
// ZIP reader (central directory + store/deflate via DecompressionStream).
async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function extractZipEntries(buffer) {
  const bytes = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  // Find End Of Central Directory record.
  let eocd = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP file');
  const total = dv.getUint16(eocd + 10, true);
  let pos = dv.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const out = [];
  for (let n = 0; n < total; n++) {
    if (pos + 46 > bytes.length || dv.getUint32(pos, true) !== 0x02014b50) break;
    const method = dv.getUint16(pos + 10, true);
    const compSize = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localOffset = dv.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith('/') || name.startsWith('__MACOSX/') || name.split('/').pop().startsWith('._')) continue;
    // Local header -> file data.
    if (localOffset + 30 > bytes.length || dv.getUint32(localOffset, true) !== 0x04034b50) continue;
    const lNameLen = dv.getUint16(localOffset + 26, true);
    const lExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const comp = bytes.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = comp;
    else if (method === 8) data = await inflateRaw(comp);
    else continue;
    out.push({ name: name.split('/').pop(), path: name, bytes: data });
  }
  return out;
}

export async function extractMybFilesFromZip(buffer) {
  const entries = await extractZipEntries(buffer);
  const decoder = new TextDecoder();
  return entries
    .filter((e) => e.name.toLowerCase().endsWith('.myb'))
    .map((e) => ({ name: e.name, text: decoder.decode(e.bytes) }));
}

// Downscale a preview image (brush-pack PNG/JPG) to a small data URL for
// the palette cell thumbnail. Returns null on any failure.
export async function imageBytesToThumbDataURL(bytes, mime = 'image/png') {
  try {
    if (typeof createImageBitmap !== 'function') return null;
    const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
    const maxDim = 72;
    const scale = Math.min(1, maxDim / Math.max(1, bmp.width), maxDim / Math.max(1, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    return c.toDataURL('image/webp', 0.6);
  } catch (_) {
    return null;
  }
}
