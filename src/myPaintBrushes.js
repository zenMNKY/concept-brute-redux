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

export function cloneMyPaintBrush(brush) {
  if (!brush) return null;
  const copy = JSON.parse(JSON.stringify(brush));
  delete copy._stamp;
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
        const { _stamp, ...rest } = b;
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
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 62);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(Math.max(0.001, hardness * 0.85), 'rgba(0,0,0,1)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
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
    return SETTING_FIELDS.find((f) => f.key === key) || SETTING_FIELDS[0] || null;
  }

  _curveInputRange(inputName, pts) {
    if (CURVE_INPUT_RANGES[inputName]) return CURVE_INPUT_RANGES[inputName];
    let lo = 0, hi = 1;
    (pts || []).forEach((pt) => { lo = Math.min(lo, pt[0]); hi = Math.max(hi, pt[0]); });
    if (hi - lo < 0.001) hi = lo + 1;
    return [lo, hi];
  }

  _curvePoints(brush, settingKey, inputName) {
    const curves = brush?.settings?.[settingKey]?.curves || {};
    const pts = curves[inputName];
    return Array.isArray(pts) ? pts.map((pt) => [pt[0], pt[1]]) : [];
  }

  _initCurveEditor() {
    const settingSel = document.getElementById('mypaint-curve-setting');
    const inputSel = document.getElementById('mypaint-curve-input');
    const canvas = document.getElementById('mypaint-curve-canvas');
    if (!settingSel || !inputSel || !canvas) return;
    if (!settingSel.options.length) {
      SETTING_FIELDS.forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f.key;
        opt.textContent = f.label;
        settingSel.appendChild(opt);
      });
    }
    settingSel.onchange = () => this._refreshCurveEditor();
    inputSel.onchange = () => this._drawCurveEditor();

    const btnAdd = document.getElementById('mypaint-curve-add');
    const btnDel = document.getElementById('mypaint-curve-del');
    const btnReset = document.getElementById('mypaint-curve-reset');
    if (btnAdd) btnAdd.onclick = () => {
      const brush = this._activeBrush();
      const field = this._curveSettingField();
      const inputName = inputSel.value;
      if (!brush || !field || !inputName) return;
      const pts = this._curvePoints(brush, field.key, inputName);
      const [x0, x1] = this._curveInputRange(inputName, pts);
      pts.push([(x0 + x1) / 2, (field.min + field.max) / 2]);
      pts.sort((a, b) => a[0] - b[0]);
      this._setCurvePoints(brush, field.key, inputName, pts);
      this._drawCurveEditor();
    };
    if (btnDel) btnDel.onclick = () => {
      const brush = this._activeBrush();
      const field = this._curveSettingField();
      const inputName = inputSel.value;
      if (!brush || !field || !inputName) return;
      const pts = this._curvePoints(brush, field.key, inputName);
      pts.pop();
      this._setCurvePoints(brush, field.key, inputName, pts);
      this._drawCurveEditor();
    };
    if (btnReset) btnReset.onclick = () => {
      const brush = this._activeBrush();
      const field = this._curveSettingField();
      const inputName = inputSel.value;
      if (!brush || !field || !inputName) return;
      this._setCurvePoints(brush, field.key, inputName, []);
      this._drawCurveEditor();
    };

    let dragIdx = -1;
    const toRaw = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
      return [nx, ny];
    };
    canvas.addEventListener('pointerdown', (e) => {
      const brush = this._activeBrush();
      const field = this._curveSettingField();
      const inputName = inputSel.value;
      if (!brush || !field || !inputName) return;
      const pts = this._curvePoints(brush, field.key, inputName);
      if (!pts.length) return;
      const [nx, ny] = toRaw(e);
      const [x0, x1] = this._curveInputRange(inputName, pts);
      const yr = Math.max(0.0001, field.max - field.min);
      let best = -1, bestDist = 0.09;
      pts.forEach((pt, i) => {
        const px = (pt[0] - x0) / (x1 - x0);
        const py = 1 - (pt[1] - field.min) / yr;
        const dist = Math.hypot(px - nx, py - ny);
        if (dist < bestDist) { bestDist = dist; best = i; }
      });
      if (best < 0) return;
      dragIdx = best;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (dragIdx < 0) return;
      const brush = this._activeBrush();
      const field = this._curveSettingField();
      const inputName = inputSel.value;
      if (!brush || !field || !inputName) return;
      const pts = this._curvePoints(brush, field.key, inputName);
      if (!pts[dragIdx]) return;
      const [nx, ny] = toRaw(e);
      const [x0, x1] = this._curveInputRange(inputName, pts);
      const yr = Math.max(0.0001, field.max - field.min);
      pts[dragIdx] = [x0 + nx * (x1 - x0), field.max - ny * yr];
      pts.sort((a, b) => a[0] - b[0]);
      this._drawCurveEditor(pts);
      this._curveDragPts = pts;
    });
    const endDrag = () => {
      if (dragIdx < 0) return;
      dragIdx = -1;
      const brush = this._activeBrush();
      const field = this._curveSettingField();
      const inputName = inputSel.value;
      if (brush && field && inputName && this._curveDragPts) {
        this._setCurvePoints(brush, field.key, inputName, this._curveDragPts);
      }
      this._curveDragPts = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }

  _setCurvePoints(brush, settingKey, inputName, pts) {
    rememberSavedSettings(brush);
    if (!brush.settings[settingKey]) {
      const field = SETTING_FIELDS.find((f) => f.key === settingKey);
      brush.settings[settingKey] = { value: field ? field.def : 0, curves: {} };
    }
    if (!brush.settings[settingKey].curves) brush.settings[settingKey].curves = {};
    const clean = (pts || []).filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      .sort((a, b) => a[0] - b[0]);
    if (clean.length) brush.settings[settingKey].curves[inputName] = clean;
    else delete brush.settings[settingKey].curves[inputName];
    delete brush._stamp;
    if (brush.settings[settingKey]) this._apply(brush);
    this._refreshCurveEditor();
  }

  _refreshCurveEditor() {
    const settingSel = document.getElementById('mypaint-curve-setting');
    const inputSel = document.getElementById('mypaint-curve-input');
    if (!settingSel || !inputSel) return;
    const brush = this._activeBrush();
    const field = this._curveSettingField();
    const prevInput = inputSel.value;
    inputSel.innerHTML = '';
    const curves = (brush && field && brush.settings[field.key]?.curves) || {};
    const names = Object.keys(curves);
    if (!names.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '(no curves — pick an input in +POINT)';
      inputSel.appendChild(opt);
      // Offer common inputs so a curve can be created from scratch.
      ['pressure', 'speed1', 'speed2', 'random', 'stroke', 'direction'].forEach((n) => {
        const o = document.createElement('option');
        o.value = n;
        o.textContent = `add: ${n}`;
        inputSel.appendChild(o);
      });
    } else {
      names.forEach((n) => {
        const o = document.createElement('option');
        o.value = n;
        o.textContent = n;
        inputSel.appendChild(o);
      });
    }
    if (prevInput && Array.from(inputSel.options).some((o) => o.value === prevInput)) {
      inputSel.value = prevInput;
    }
    this._drawCurveEditor();
  }

  _drawCurveEditor(overridePts = null) {
    const canvas = document.getElementById('mypaint-curve-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#cccccc';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo((W / 4) * i, 0); ctx.lineTo((W / 4) * i, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, (H / 4) * i); ctx.lineTo(W, (H / 4) * i); ctx.stroke();
    }
    const brush = this._activeBrush();
    const field = this._curveSettingField();
    const inputSel = document.getElementById('mypaint-curve-input');
    const inputName = inputSel ? inputSel.value : '';
    if (!brush || !field || !inputName) return;
    const pts = overridePts || this._curvePoints(brush, field.key, inputName);
    const [x0, x1] = this._curveInputRange(inputName, pts);
    const yr = Math.max(0.0001, field.max - field.min);
    const toXY = (pt) => [
      ((pt[0] - x0) / Math.max(0.0001, x1 - x0)) * W,
      H - ((pt[1] - field.min) / yr) * H
    ];
    if (pts.length) {
      ctx.strokeStyle = '#0071BD';
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((pt, i) => {
        const [px, py] = toXY(pt);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
      pts.forEach((pt) => {
        const [px, py] = toXY(pt);
        ctx.fillStyle = '#F15B85';
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.rect(px - 4, py - 4, 8, 8);
        ctx.fill(); ctx.stroke();
      });
    } else {
      ctx.fillStyle = '#999999';
      ctx.font = '10px monospace';
      ctx.fillText('no curve (constant value)', 8, H / 2);
    }
  }

  _activeBrush() {
    const tm = this.app.tipManager;
    if (!tm || tm.activeBrushKind !== 'mypaint') return null;
    return tm.getActiveMyPaintBrush?.() || null;
  }

  _setSetting(brush, key, value) {
    rememberSavedSettings(brush);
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
