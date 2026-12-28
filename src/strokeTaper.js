// Tail fade: thin out the beginning and the end of a stroke (no stabilizer needed).
// The end is drawn on release, carrying on in the direction of the last movement.
import { TOOLS } from './constants.js';

const KEY = 'brute_tail_fade_v1';
const PX = 3; // screen pixels of taper per slider step
let cfg = { start: 0, end: 0 };
try { cfg = { ...cfg, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) {}

const applies = (engine) => [TOOLS.BRUSH, TOOLS.ERASER, TOOLS.SMUDGE].includes(engine.brush.type);
const curve = (x) => 0.04 + 0.96 * Math.pow(Math.min(1, Math.max(0, x)), 0.8);

export function taperReset(engine) {
  engine._taper = { dist: 0, trail: [], tail: 0 };
}

// Size factor for this segment's two ends; also follows the path of the stroke.
export function taperSegment(engine, from, to) {
  const t = engine._taper;
  if (t?.tail) return [1, 1]; // the end taper sets its own factors
  engine._taperNow = 1;
  if (!t || !applies(engine)) return [1, 1];
  const before = t.dist;
  t.dist += Math.hypot(to.x - from.x, to.y - from.y);
  t.trail.push({ x: to.x, y: to.y });
  if (t.trail.length > 60) t.trail.shift();
  const length = (cfg.start * PX) / (engine.zoom || 1);
  if (length <= 0) return [1, 1];
  const a = curve(before / length), b = curve(t.dist / length);
  engine._taperNow = (a + b) / 2;
  return [a, b];
}

export function taperFinish(engine) {
  const t = engine._taper;
  if (!t || t.tail || !applies(engine) || cfg.end <= 0 || t.trail.length < 2) return;
  const points = engine.strokePoints;
  const last = points?.[points.length - 1];
  const zoom = engine.zoom || 1;
  const tip = t.trail[t.trail.length - 1];
  let back = null;
  for (let i = t.trail.length - 2; i >= 0; i--) {
    back = t.trail[i];
    if (Math.hypot(tip.x - back.x, tip.y - back.y) * zoom >= 12) break;
  }
  const span = back ? Math.hypot(tip.x - back.x, tip.y - back.y) : 0;
  if (!last || span * zoom < 4) return; // a dot has no direction
  const dx = (tip.x - back.x) / span, dy = (tip.y - back.y) / span;
  const length = (cfg.end * PX) / zoom, steps = 10;
  t.tail = 1;
  let from = { ...last, x: tip.x, y: tip.y };
  for (let i = 1; i <= steps; i++) {
    const a = curve(1 - (i - 1) / steps), b = curve(1 - i / steps);
    const to = { ...last, x: tip.x + (dx * length * i) / steps, y: tip.y + (dy * length * i) / steps };
    engine._taperNow = (a + b) / 2;
    engine._paintOnChunks(from, to, last.size * a, last.opacity * Math.sqrt(a), last.color,
      last.size * b, last.opacity * Math.sqrt(b), last.color);
    from = to;
  }
  engine._taperNow = 1;
}

export function installTailFade() {
  const anchor = document.getElementById('stabilizer-control');
  if (!anchor) return;
  const rows = [['start', 'TAIL FADE START'], ['end', 'TAIL FADE END']].map(([key, label]) => {
    const row = document.createElement('div');
    row.className = 'brush-setting tail-fade';
    row.innerHTML = `<div class="setting-label" style="display:flex;justify-content:space-between;font-size:9px;font-weight:900"><span>${label}</span><span></span></div>`
      + '<input type="range" min="0" max="100" class="minimal-range" style="width:100%">';
    const input = row.querySelector('input'), value = row.querySelector('.setting-label span:last-child');
    input.value = cfg[key];
    value.textContent = `${cfg[key]}%`;
    input.oninput = () => {
      cfg[key] = Number(input.value);
      value.textContent = `${cfg[key]}%`;
      try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (_) {}
    };
    return row;
  });
  anchor.after(...rows);
  const sync = () => rows.forEach((r) => { r.style.display = anchor.style.display === 'none' ? 'none' : 'block'; });
  new MutationObserver(sync).observe(anchor, { attributes: true, attributeFilter: ['style'] });
  sync();
}
