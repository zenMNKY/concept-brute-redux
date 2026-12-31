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

// libmypaint curves are straight segments (64 points at most).
export function sampleAutoBezier(nodes) {
  const per = Math.max(1, Math.min(8, Math.floor(63 / (nodes.length - 1))));
  const out = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    for (let j = 0; j < per; j++) {
      const x = nodes[i][0] + ((nodes[i + 1][0] - nodes[i][0]) * j) / per;
      out.push([x, evalCurve(nodes, x, true)]);
    }
  }
  const last = nodes[nodes.length - 1];
  out.push([last[0], last[1]]);
  return out;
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
        const { _stamp, _live, ...rest } = b;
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
  ctx.rotate(rad);
  ctx.scale(1, 1 / ratio);

  // Get gradient settings
  const gradient = getBrushGradient(brush);
  let grad;
  if (gradient && gradient.type && gradient.colors && gradient.colors.length >= 2) {
    const colors = gradient.colors.slice(0, 5).map(hexToCanvasColor);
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
  c._tipVersion = 1;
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
        head.innerHTML = `<span style="font-size:8px;font-weight:900;">${field.label}</span>`;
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
        this._rows.set(field.key, { slider, val, field });
      });

      // ---------------------------------------------------------- GRADIENT
      // Dedicated editor for the mypaint tip gradient (OFF / LINEAR / RADIAL)
      // with up to five colour stops. Values live in the brush settings as
      // gradient_type + gradient_color1..5 (0xRRGGBB) + gradient_stop1..5.
      const gradContent = makeSection('GRADIENT', 'mypaint-cat-gradient');
      const gradTypeRow = document.createElement('div');
      gradTypeRow.className = 'settings-group';
      gradTypeRow.style.marginBottom = '6px';
      const gradTypeHead = document.createElement('div');
      gradTypeHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
      gradTypeHead.innerHTML = '<span style="font-size:8px;font-weight:900;">GRADIENT TYPE</span>';
      const gradTypeSel = document.createElement('select');
      gradTypeSel.id = 'mypaint-gradient-type';
      gradTypeSel.className = 'full-width';
      gradTypeSel.style.cssText = 'border:2px solid #000;font-family:inherit;font-size:10px;width:100%;';
      [['0', 'OFF'], ['1', 'LINEAR (L → R)'], ['2', 'RADIAL (CENTER OUT)']].forEach(([v, t]) => {
        const o = document.createElement('option');
        o.value = v; o.textContent = t;
        gradTypeSel.appendChild(o);
      });
      gradTypeRow.append(gradTypeHead, gradTypeSel);
      gradContent.appendChild(gradTypeRow);

      this._gradRows = [];
      for (let i = 1; i <= 5; i++) {
        const row = document.createElement('div');
        row.className = 'settings-group';
        row.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:6px;';
        const col = document.createElement('input');
        col.type = 'color';
        col.id = `mypaint-gradient-color${i}`;
        col.style.cssText = 'width:34px;height:24px;border:2px solid #000;padding:0;background:#fff;cursor:pointer;flex-shrink:0;';
        const stopWrap = document.createElement('div');
        stopWrap.style.flex = '1';
        const stopHead = document.createElement('div');
        stopHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
        const stopLbl = document.createElement('span');
        stopLbl.style.cssText = 'font-size:8px;font-weight:900;';
        stopLbl.textContent = `COLOR ${i}`;
        const stopVal = document.createElement('span');
        stopVal.style.cssText = 'font-size:9px;font-weight:900;';
        stopHead.append(stopLbl, stopVal);
        const stop = document.createElement('input');
        stop.type = 'range';
        stop.min = '0'; stop.max = '1'; stop.step = '0.01';
        stop.className = 'brutal-range';
        stop.style.width = '100%';
        stopWrap.append(stopHead, stop);
        row.append(col, stopWrap);
        gradContent.appendChild(row);
        this._gradRows.push({ col, stop, stopVal, index: i });

        col.addEventListener('input', () => {
          const brush = this._activeBrush();
          if (!brush) return;
          const num = parseInt(col.value.slice(1), 16) || 0;
          this._setSetting(brush, `gradient_color${i}`, num);
          this._apply(brush);
        });
        stop.addEventListener('input', () => {
          const brush = this._activeBrush();
          if (!brush) return;
          const v = parseFloat(stop.value);
          stopVal.textContent = v.toFixed(2);
          this._setSetting(brush, `gradient_stop${i}`, v);
          this._apply(brush);
        });
      }
      this._gradTypeSel = gradTypeSel;
      gradTypeSel.addEventListener('change', () => {
        const brush = this._activeBrush();
        if (!brush) return;
        this._setSetting(brush, 'gradient_type', parseInt(gradTypeSel.value, 10) || 0);
        this._apply(brush);
        this._refreshGradientEnabled();
      });

      // Foldable behaviour for the static INPUT CURVES category too.
      const curvesCat = document.getElementById('mypaint-cat-curves');
      if (curvesCat) {
        if (collapsedMap['mypaint-cat-curves']) curvesCat.classList.add('category-collapsed');
        const curvesHead = curvesCat.querySelector('.category-header');
        if (curvesHead) {
          curvesHead.onclick = () => {
            curvesCat.classList.toggle('category-collapsed');
            collapsedMap['mypaint-cat-curves'] = curvesCat.classList.contains('category-collapsed');
            saveCollapsed();
          };
        }
      }
    }

    try { this._initCurveEditor(); } catch (_) {}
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

  _curveSettingField() {
    const sel = document.getElementById('mypaint-curve-setting');
    const key = sel ? sel.value : '';
    if (key === 'flow') return FLOW_CURVE;
    return SETTING_FIELDS.find((f) => f.key === key) || SETTING_FIELDS[0] || null;
  }

  _curveInputRange(inputName, pts) {
    let [lo, hi] = CURVE_INPUT_RANGES[inputName] || [0, 1];
    (pts || []).forEach((pt) => { lo = Math.min(lo, pt[0]); hi = Math.max(hi, pt[0]); });
    if (hi - lo < 0.001) hi = lo + 1;
    return [lo, hi];
  }

  // Control points being edited. A curve from the .myb file is shown with its
  // own straight segments until edited; with no curve, a flat neutral line.
  _curveState() {
    const brush = this._activeBrush();
    const field = this._curveSettingField();
    const inputName = document.getElementById('mypaint-curve-input')?.value;
    if (!brush || !field || !inputName) return null;
    const entry = brush.settings[field.key];
    const own = entry?.curves?.[inputName];
    const edited = entry?.nodes?.[inputName];
    const source = edited || own;
    let nodes = source && source.length > 1 ? source.map((p) => [p[0], p[1]]) : null;
    const [x0, x1] = this._curveInputRange(inputName, nodes);
    const smooth = !!edited || !nodes;
    if (!nodes) nodes = [[x0, 0], [x1, 0]];
    // Curve values are offsets added to the setting, so zero is mid-height.
    let span = field.max - field.min;
    nodes.forEach((p) => { span = Math.max(span, Math.abs(p[1])); });
    return { brush, field, inputName, nodes, smooth, x0, x1, span };
  }

  _storeCurve(st) {
    const { brush, field, inputName, nodes } = st;
    rememberSavedSettings(brush);
    if (!brush.settings[field.key]) brush.settings[field.key] = { value: field.def, curves: {} };
    const entry = brush.settings[field.key];
    entry.curves = entry.curves || {};
    entry.nodes = entry.nodes || {};
    entry.nodes[inputName] = nodes.map((p) => [p[0], p[1]]);
    entry.curves[inputName] = sampleAutoBezier(nodes);
    delete brush._stamp;
    this._apply(brush);
  }

  _initCurveEditor() {
    const settingSel = document.getElementById('mypaint-curve-setting');
    const inputSel = document.getElementById('mypaint-curve-input');
    const canvas = document.getElementById('mypaint-curve-canvas');
    if (!settingSel || !inputSel || !canvas) return;
    if (!settingSel.options.length) {
      [FLOW_CURVE, ...SETTING_FIELDS].forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f.key;
        opt.textContent = f.label;
        settingSel.appendChild(opt);
      });
    }
    canvas.width = 256;
    canvas.height = 256;
    Object.assign(canvas.style, { width: '100%', height: 'auto', aspectRatio: '1 / 1', touchAction: 'none' });
    // Repaint the graph when the theme changes.
    new MutationObserver(() => this._drawCurveEditor())
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    settingSel.onchange = () => this._refreshCurveEditor();
    inputSel.onchange = () => this._refreshCurveEditor();
    ['mypaint-curve-add', 'mypaint-curve-del'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.style.display = 'none';
    });
    const btnReset = document.getElementById('mypaint-curve-reset');
    if (btnReset) btnReset.onclick = () => {
      const st = this._curveState();
      const entry = st && st.brush.settings[st.field.key];
      if (!entry) return;
      rememberSavedSettings(st.brush);
      delete entry.curves?.[st.inputName];
      delete entry.nodes?.[st.inputName];
      delete st.brush._stamp;
      this._apply(st.brush);
      this._refreshCurveEditor();
    };

    let drag = null; // { st, idx, start, outside, moved }
    const pointer = (ev) => {
      const r = canvas.getBoundingClientRect();
      return { nx: (ev.clientX - r.left) / r.width, ny: (ev.clientY - r.top) / r.height, size: r.width, r };
    };
    const toNorm = (st, p) => [(p[0] - st.x0) / (st.x1 - st.x0), 0.5 - p[1] / (2 * st.span)];
    const fromNorm = (st, nx, ny) => [st.x0 + nx * (st.x1 - st.x0), (0.5 - ny) * 2 * st.span];

    canvas.addEventListener('pointerdown', (e) => {
      const st = this._curveState();
      if (!st) return;
      e.preventDefault();
      const { nx, ny, size } = pointer(e);
      let idx = -1, best = 20 / size;
      st.nodes.forEach((p, i) => {
        const [px, py] = toNorm(st, p);
        const d = Math.hypot(px - nx, py - ny);
        if (d < best) { best = d; idx = i; }
      });
      let added = false;
      if (idx < 0 && st.nodes.length < 32) {
        // Tapping the line itself adds a point there.
        const x = st.x0 + nx * (st.x1 - st.x0);
        const y = evalCurve(st.nodes, x, st.smooth);
        const [, py] = toNorm(st, [x, y]);
        if (Math.abs(py - ny) * size > 22 || x <= st.nodes[0][0] || x >= st.nodes[st.nodes.length - 1][0]) return;
        idx = st.nodes.findIndex((p) => p[0] > x);
        st.nodes.splice(idx, 0, [x, y]);
        st.smooth = true;
        added = true;
      }
      if (idx < 0) return;
      drag = { st, idx, id: e.pointerId, outside: false, moved: added };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      this._drawCurveEditor(st, -1);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      e.preventDefault();
      const { st, idx } = drag;
      const { nx, ny, r } = pointer(e);
      const margin = 24;
      const last = st.nodes.length - 1;
      drag.outside = idx > 0 && idx < last &&
        (e.clientX < r.left - margin || e.clientX > r.right + margin ||
         e.clientY < r.top - margin || e.clientY > r.bottom + margin);
      const p = fromNorm(st, Math.max(0, Math.min(1, nx)), Math.max(0, Math.min(1, ny)));
      const gap = (st.x1 - st.x0) * 0.005;
      // End points move up and down only, as in Clip Studio Paint.
      const x = idx === 0 || idx === last ? st.nodes[idx][0]
        : Math.max(st.nodes[idx - 1][0] + gap, Math.min(st.nodes[idx + 1][0] - gap, p[0]));
      st.nodes[idx] = [x, p[1]];
      st.smooth = true;
      drag.moved = true;
      this._drawCurveEditor(st, drag.outside ? idx : -1);
    });

    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { st, idx, outside, moved } = drag;
      drag = null;
      if (outside && e.type === 'pointerup') st.nodes.splice(idx, 1);
      if (moved) this._storeCurve(st);
      this._refreshCurveEditor();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  _refreshCurveEditor() {
    const inputSel = document.getElementById('mypaint-curve-input');
    if (!inputSel) return;
    const brush = this._activeBrush();
    const field = this._curveSettingField();
    const prev = inputSel.value;
    const curves = (brush && field && brush.settings[field.key]?.curves) || {};
    const common = ['pressure', 'speed1', 'speed2', 'random', 'stroke', 'direction', 'tilt_declination', 'custom'];
    const names = field?.key === 'flow' ? ['pressure'] : Array.from(new Set([...common, ...Object.keys(curves)]));
    inputSel.innerHTML = '';
    names.forEach((n) => {
      const o = document.createElement('option');
      o.value = n;
      o.textContent = curves[n] ? `● ${n}` : n;
      inputSel.appendChild(o);
    });
    inputSel.value = names.includes(prev) ? prev : (Object.keys(curves)[0] || 'pressure');
    this._drawCurveEditor();
  }

  _drawCurveEditor(state = null, removing = -1) {
    const canvas = document.getElementById('mypaint-curve-canvas');
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const W = canvas.width, H = canvas.height;
    const css = getComputedStyle(document.documentElement);
    const themed = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const bg = themed('--win-bg', '#333333');
    const grid = themed('--win-border', '#5a5a5a');
    const axis = themed('--win-fg-dim', '#a1a1aa');
    const edge = themed('--win-fg', '#e8e8e8');
    canvas.style.background = bg;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      ctx.strokeStyle = i === 4 ? axis : grid;
      const x = Math.min(W - 0.5, Math.round((W / 8) * i) + 0.5);
      const y = Math.min(H - 0.5, Math.round((H / 8) * i) + 0.5);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    const st = state || this._curveState();
    if (!st) return;
    const nodes = st.nodes.filter((_, i) => i !== removing);
    const X = (x) => ((x - st.x0) / (st.x1 - st.x0)) * W;
    const Y = (y) => (0.5 - y / (2 * st.span)) * H;
    ctx.strokeStyle = '#0071BD';
    ctx.lineWidth = 3;
    ctx.beginPath();
    const first = nodes[0][0], lastX = nodes[nodes.length - 1][0];
    for (let i = 0; i <= 128; i++) {
      const x = first + ((lastX - first) * i) / 128;
      const y = evalCurve(nodes, x, st.smooth);
      if (i) ctx.lineTo(X(x), Y(y)); else ctx.moveTo(X(x), Y(y));
    }
    ctx.stroke();
    nodes.forEach((p) => {
      ctx.fillStyle = '#F15B85';
      ctx.strokeStyle = edge;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(X(p[0]) - 6, Y(p[1]) - 6, 12, 12);
      ctx.fill(); ctx.stroke();
    });
  }

  _activeBrush() {
    const tm = this.app.tipManager;
    if (!tm || tm.activeBrushKind !== 'mypaint') return null;
    return tm.getActiveMyPaintBrush?.() || null;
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
    try { this._refreshCurveEditor(); } catch (_) {}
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
