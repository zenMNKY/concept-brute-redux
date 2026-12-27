// Pen pressure on/off buttons beside SIZE, OPACITY and FLOW.
// Brute tools: remembered per tool. MyPaint: saved inside the brush.
const KINDS = ['size', 'opacity', 'flow'];
const KEY = 'brute_pen_toggles_v1';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) {}
const FULL = [[0, -1], [1, 0]]; // offset curve: nothing at no pressure, full at full

const influence = (b, kind) => {
  if (kind === 'size') return b.pressureSizeInfluence ?? b.pressureInfluence ?? 1;
  if (kind === 'opacity') return b.pressureOpacityInfluence ?? b.pressureInfluence ?? 1;
  return b.pressureFlowInfluence || 0;
};

// The pressure influence the stroke engine should use.
export function penInfluence(engine, kind) {
  const base = influence(engine.brush, kind);
  const on = saved[engine.brush.type]?.[kind];
  if (on === false) return 0;
  return on === true && !base ? 1 : base;
}

const PRESSURE_SETTINGS = { size: ['radius_logarithmic'], opacity: ['opaque', 'opaque_multiply'] };
const curveOf = (brush, key) => brush?.settings?.[key]?.curves?.pressure;

export function mybToggle(brush, kind) {
  const own = brush?.penToggles?.[kind];
  if (own !== undefined) return own;
  if (kind === 'flow') return !!(brush?.settings?.flow?.nodes?.pressure || curveOf(brush, 'flow'));
  return PRESSURE_SETTINGS[kind].some((k) => !!curveOf(brush, k));
}

// The brush as libmypaint should see it with the buttons applied.
export function mybWithToggles(brush) {
  const t = brush?.penToggles;
  if (!t) return brush;
  const settings = { ...brush.settings };
  const edit = (key, fn) => {
    const s = settings[key] || { value: key === 'radius_logarithmic' ? 2 : key === 'opaque' ? 1 : 0, curves: {} };
    settings[key] = fn({ ...s, curves: { ...s.curves } });
  };
  if (t.size === false) edit('radius_logarithmic', (s) => { delete s.curves.pressure; return s; });
  if (t.size === true && !curveOf(brush, 'radius_logarithmic')) edit('radius_logarithmic', (s) => { s.curves.pressure = FULL; return s; });
  if (t.opacity === false) {
    PRESSURE_SETTINGS.opacity.forEach((key) => {
      const curve = curveOf(brush, key);
      if (!curve?.length) return;
      // Keep what the brush gives at full pressure.
      edit(key, (s) => { s.value = (s.value || 0) + Number(curve[curve.length - 1][1] || 0); delete s.curves.pressure; return s; });
    });
  }
  if (t.opacity === true && !PRESSURE_SETTINGS.opacity.some((k) => curveOf(brush, k))) edit('opaque', (s) => { s.curves.pressure = FULL; return s; });
  return { ...brush, settings };
}

export function mybFlowCurve(brush, own) {
  if (brush?.penToggles?.flow === false) return undefined;
  if (brush?.penToggles?.flow === true && !(own?.length > 1)) return FULL;
  return own;
}

export function installPenToggles(app) {
  const rows = [['control-size', 'brush-size'], ['control-opacity', 'brush-opacity'], ['control-flow', 'brush-flow']];
  const buttons = KINDS.map((kind, i) => {
    const header = document.getElementById(rows[i][1])?.closest('.slider-container')?.querySelector('.slider-header');
    if (!header) return null;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pen-toggle';
    b.title = `Pen pressure for ${kind}`;
    b.setAttribute('aria-label', b.title);
    b.innerHTML = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M17 3l4 4L8 20l-5 1 1-5z"/></svg>';
    header.insertBefore(b, header.lastElementChild);
    b.onclick = (e) => {
      e.stopPropagation();
      const myb = activeMyb();
      if (myb) {
        myb.penToggles = { ...myb.penToggles, [kind]: !mybToggle(myb, kind) };
        app.tipManager.myPaintStore.save();
      } else {
        const tool = app.engine.brush.type;
        saved[tool] = { ...saved[tool], [kind]: !penInfluence(app.engine, kind) };
        try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (_) {}
      }
      sync();
    };
    return b;
  });
  const activeMyb = () => app._activeMyb?.() || null;
  function sync() {
    if (!app.engine) return;
    const myb = activeMyb();
    const usable = !!myb || ['brush', 'eraser', 'smudge'].includes(app.engine.brush.type);
    buttons.forEach((b, i) => {
      if (!b) return;
      const on = usable && (myb ? mybToggle(myb, KINDS[i]) : !!penInfluence(app.engine, KINDS[i]));
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = !usable;
    });
  }
  const later = () => setTimeout(sync, 80);
  document.addEventListener('click', later, true);
  document.addEventListener('keyup', later, true);
  setTimeout(sync, 1200);
}
