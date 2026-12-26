// Global pen pressure curve: brute tools always, MyPaint only when switched on.
import { evalPoints } from './realPaint.js';
import { createCurve } from './curveWidget.js';

const KEY = 'brute_global_pressure_v1';
const linear = () => [[0, 0], [1, 1]];
let state = { points: linear(), myb: false };
try { state = { ...state, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {} };

export function applyGlobalPressure(pressure, engine) {
  if (engine?.app?.tipManager?.activeBrushKind === 'mypaint' && !state.myb) return pressure;
  const p = state.points;
  if (p.length === 2 && p[0][0] === 0 && p[0][1] === 0 && p[1][0] === 1 && p[1][1] === 1) return pressure;
  return Math.max(0.01, Math.min(1, evalPoints(p, pressure)));
}

export function installPressureSettings() {
  const tab = document.getElementById('tab-general');
  if (!tab) return;
  const group = document.createElement('div');
  group.className = 'settings-group';
  group.innerHTML = '<label class="settings-label">GLOBAL PEN PRESSURE</label>'
    + '<label class="gp-row">ALSO FOR MYPAINT <input type="checkbox"></label>'
    + '<button type="button" class="mini-btn">RESET CURVE</button>';
  const curve = createCurve(() => state.points, (pts) => { state.points = pts; save(); curve.draw(); });
  group.insertBefore(curve.canvas, group.children[1]);
  const check = group.querySelector('input');
  check.checked = state.myb;
  check.onchange = () => { state.myb = check.checked; save(); };
  group.querySelector('button').onclick = () => { state.points = linear(); save(); curve.draw(); };
  tab.insertBefore(group, tab.children[1] || null);
  curve.draw();
  new MutationObserver(() => curve.draw())
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
