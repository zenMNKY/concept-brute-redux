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
    opacity: clamp(g('opacity', 0.9), 0, 1),
    flow: clamp(g('flow', 0.8), 0, 1),
    spacing: clamp(0.25 / dabs, 0.02, 0.5),
    jitterSize: clamp(g('radius_by_random', 0), 0, 1),
    smudge: clamp(g('smudge', 0), 0, 1),
    eraser: g('eraser', 0) > 0.5
  };
}

// ---------------------------------------------------------- settings popup
const SETTING_FIELDS = [
  { key: 'radius_logarithmic', label: 'RADIUS', min: -0.5, max: 5.3, step: 0.01, def: 2.0, fmt: (v) => `${Math.round(2 * Math.exp(v))}px` },
  { key: 'hardness', label: 'HARDNESS', min: 0, max: 1, step: 0.01, def: 0.8, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'opacity', label: 'OPACITY', min: 0, max: 1, step: 0.01, def: 0.9, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'flow', label: 'FLOW', min: 0, max: 1, step: 0.01, def: 0.8, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'dabs_per_actual_radius', label: 'DABS / RADIUS', min: 0.2, max: 4, step: 0.05, def: 1, fmt: (v) => v.toFixed(2) },
  { key: 'radius_by_random', label: 'RADIUS RANDOM', min: 0, max: 1, step: 0.01, def: 0, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'elliptical_dab_ratio', label: 'ELLIPTICAL RATIO', min: 1, max: 5, step: 0.01, def: 1, fmt: (v) => v.toFixed(2) },
  { key: 'elliptical_dab_angle', label: 'ELLIPTICAL ANGLE', min: 0, max: 180, step: 1, def: 90, fmt: (v) => `${Math.round(v)}°` },
  { key: 'smudge', label: 'SMUDGE', min: 0, max: 1, step: 0.01, def: 0, fmt: (v) => `${Math.round(v * 100)}%` }
];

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
        rowsBox.appendChild(row);
        this._rows.set(field.key, { slider, val, field });
      });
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

  _activeBrush() {
    const tm = this.app.tipManager;
    if (!tm || tm.activeBrushKind !== 'mypaint') return null;
    return tm.getActiveMyPaintBrush?.() || null;
  }

  _setSetting(brush, key, value) {
    if (!brush.settings[key]) brush.settings[key] = { value, curves: {} };
    brush.settings[key].value = value;
    delete brush._stamp;
  }

  _onFieldInput(field, rawValue, valEl) {
    const brush = this._activeBrush();
    if (!brush) return;
    const stored = rawValue; // elliptical angle is stored in degrees (libmypaint spec)
    this._setSetting(brush, field.key, stored);
    if (valEl) valEl.textContent = field.fmt(rawValue);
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
      refs.val.textContent = field.fmt(clamp(display, field.min, field.max));
    });
    const eraserChk = document.getElementById('mypaint-eraser-chk');
    if (eraserChk) eraserChk.checked = getMyPaintSetting(brush, 'eraser', 0) > 0.5;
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
