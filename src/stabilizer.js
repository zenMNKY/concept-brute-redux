// Live stroke stabilizer for brush, smudge and eraser strokes (regular and
// MyPaint): the painted point eases towards the pointer, keeps easing while
// the pointer rests, and catches up when the stroke ends.
import { TOOLS } from './constants.js';
import { beginMainBrushBatch, flushMainBrushBatch } from './tools/mainBrushGpu.js';
import { beginEraserBatch, flushEraserBatch } from './tools/eraser.js';

const KEY = 'brute_stabilizer';
const clampStrength = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
let strength = 0;
try { strength = clampStrength(localStorage.getItem(KEY)); } catch (_) {}

export const getStabilizer = () => strength;
export function setStabilizer(v) {
  strength = clampStrength(v);
  try { localStorage.setItem(KEY, String(strength)); } catch (_) {}
}

function copyEvent(e, x, y, timeStamp, stabilized) {
  return {
    clientX: x, clientY: y, timeStamp,
    pointerId: e.pointerId, pointerType: e.pointerType,
    pressure: e.pressure, tiltX: e.tiltX || 0, tiltY: e.tiltY || 0,
    button: e.button, buttons: e.buttons,
    altKey: !!e.altKey, ctrlKey: !!e.ctrlKey, metaKey: !!e.metaKey, shiftKey: !!e.shiftKey,
    target: e.target, _stabilized: stabilized
  };
}

function paints(engine) {
  const t = engine.brush?.type;
  return t === TOOLS.BRUSH || t === TOOLS.ERASER || t === TOOLS.SMUDGE || t === TOOLS.LASSO || t === TOOLS.LASSO_FILL;
}

function stop(engine) {
  const s = engine._stab;
  if (s?.raf) cancelAnimationFrame(s.raf);
  engine._stab = null;
}

export function beginStabilizer(engine, e) {
  if (e?._fromLazyMouse) return;
  stop(engine);
  if (!strength || !e || e.clientX === undefined || !paints(engine)) return;
  if (engine.lazyMouse?.shouldIntercept(engine.brush.type)) return; // one smoother at a time
  const t = e.timeStamp || performance.now();
  engine._stab = {
    x: e.clientX, y: e.clientY, t, raf: 0, seen: performance.now(),
    last: copyEvent(e, e.clientX, e.clientY, t, false)
  };
}

function emit(engine, evt) {
  const batchMain = engine.brush.type === TOOLS.BRUSH && engine.useGpuMainBrush;
  const batchEraser = engine.brush.type === TOOLS.ERASER && engine.useGpuEraser;
  if (batchMain) beginMainBrushBatch(engine);
  if (batchEraser) beginEraserBatch(engine);
  try {
    engine._moveStroke(evt);
  } finally {
    if (batchEraser) flushEraserBatch(engine);
    if (batchMain) flushMainBrushBatch(engine);
  }
}

function follow(engine) {
  const s = engine._stab;
  if (!s || s.raf) return;
  s.raf = requestAnimationFrame(() => {
    s.raf = 0;
    if (engine._stab !== s || !engine.isDrawing) return;
    if (Math.hypot(s.last.clientX - s.x, s.last.clientY - s.y) < 0.75) return;
    if (performance.now() - s.seen < 24) { follow(engine); return; } // events still flowing
    const l = s.last;
    s.self = true;
    emit(engine, copyEvent(l, l.clientX, l.clientY, s.t + 16, false));
    s.self = false;
  });
}

export function stabilizePoint(engine, e) {
  const s = engine._stab;
  if (!s || e._stabilized || e._fromLazyMouse || !engine.isDrawing || !paints(engine)) return e;
  if (e.pointerId !== s.last.pointerId || e.clientX === undefined) return e;
  const t = e.timeStamp || performance.now();
  const dt = Math.max(0.5, Math.min(50, t - s.t));
  const k = strength / 100;
  const alpha = 1 - Math.exp(-dt / (4 + 220 * k * k));
  s.t = Math.max(s.t, t);
  if (!s.self) s.seen = performance.now();
  s.last = copyEvent(e, e.clientX, e.clientY, t, false);
  s.x += (e.clientX - s.x) * alpha;
  s.y += (e.clientY - s.y) * alpha;
  follow(engine);
  return copyEvent(e, s.x, s.y, t, true);
}

// Draw the remaining tail up to where the pointer lifted.
export function finishStabilizer(engine, e) {
  const s = engine._stab;
  if (!s || e?._fromLazyMouse) return;
  stop(engine);
  if (!engine.isDrawing) return;
  const useLift = e && !e._skipLazyCoords && Number.isFinite(e.clientX);
  const tx = useLift ? e.clientX : s.last.clientX;
  const ty = useLift ? e.clientY : s.last.clientY;
  const dist = Math.hypot(tx - s.x, ty - s.y);
  if (dist < 0.75) return;
  const steps = Math.min(12, Math.ceil(dist / 6));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    emit(engine, copyEvent(s.last, s.x + (tx - s.x) * k, s.y + (ty - s.y) * k, s.t + i * 8, true));
  }
}
