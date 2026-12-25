// Brush angle behaviour. Default: tips follow the stroke direction.
// "Use Tilt" switches that off everywhere and takes the angle from pen tilt.
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
};

export const useTilt = () => store.get('brute_use_tilt') === '1';
export const setUseTilt = (on) => store.set('brute_use_tilt', on ? '1' : '0');

// Follow-stroke for the tools with their own checkbox: on unless unticked.
export const followStroke = (tool) => !useTilt() && store.get(`brute_follow_off_${tool}`) !== '1';

export const FOLLOW_CHECKBOXES = {
  oil: 'chk-oil-follow-stroke', fluid: 'adv-fluid-follow-stroke', air: 'adv-air-follow-stroke',
  sumi: 'adv-sumi-follow-stroke', dry: 'adv-dry-follow-stroke'
};

export const penTilt = { x: 0, y: 0 };
if (typeof window !== 'undefined') {
  const track = (e) => {
    if (e.pointerType !== 'pen') { if (e.type === 'pointerdown') penTilt.x = penTilt.y = 0; return; }
    penTilt.x = e.tiltX || 0;
    penTilt.y = e.tiltY || 0;
  };
  window.addEventListener('pointerdown', track, true);
  window.addEventListener('pointermove', track, true);
  document.addEventListener('change', (e) => {
    const tool = Object.keys(FOLLOW_CHECKBOXES).find((k) => FOLLOW_CHECKBOXES[k] === e.target?.id);
    if (tool) store.set(`brute_follow_off_${tool}`, e.target.checked ? '0' : '1');
  }, true);
}

// Stamp angle (world radians) for a regular brush segment.
export function stampAngle(engine, dx, dy) {
  const rot = engine.rotation || 0;
  if (useTilt()) {
    return (penTilt.x || penTilt.y) ? Math.atan2(penTilt.y, penTilt.x) - rot : rot;
  }
  const len = Math.hypot(dx, dy);
  if (len > 0.3) {
    const k = Math.min(1, len / 12); // smooth out jitter on short samples
    const d = engine._dir || { x: dx / len, y: dy / len };
    engine._dir = { x: d.x + (dx / len - d.x) * k, y: d.y + (dy / len - d.y) * k };
  }
  return engine._dir ? Math.atan2(engine._dir.y, engine._dir.x) : rot;
}
