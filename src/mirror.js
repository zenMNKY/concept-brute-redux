// Mirror symmetry about a line locked to the middle of the screen: move the
// canvas under it. The axis is fixed in canvas space for the length of a stroke.
export function captureMirrorAxis(engine) {
  if (!engine.mirrorSym) { engine._mirrorAxis = null; return; }
  const r = engine.getContainerRect();
  const a = engine._screenToWorld(r.width / 2, r.height / 2);
  const b = engine._screenToWorld(r.width / 2, r.height / 2 + 100);
  const dx = b.wx - a.wx, dy = b.wy - a.wy, len = Math.hypot(dx, dy) || 1;
  engine._mirrorAxis = { x: a.wx, y: a.wy, dx: dx / len, dy: dy / len, angle: Math.atan2(dy, dx) };
}

export function mirrorPoint(axis, x, y) {
  const t = (x - axis.x) * axis.dx + (y - axis.y) * axis.dy;
  return { x: 2 * (axis.x + t * axis.dx) - x, y: 2 * (axis.y + t * axis.dy) - y };
}

export function mirroredStamps(axis, stamps) {
  return stamps.map((s) => ({ ...s, ...mirrorPoint(axis, s.x, s.y), angle: s.angle ? 2 * axis.angle - s.angle : s.angle }));
}

export function toggleMirror(engine) {
  engine.mirrorSym = !engine.mirrorSym;
  let line = document.getElementById('mirror-axis-line');
  if (!line && engine.uiLayer) {
    line = document.createElement('div');
    line.id = 'mirror-axis-line';
    engine.uiLayer.appendChild(line);
  }
  if (line) line.style.display = engine.mirrorSym ? 'block' : 'none';
  return engine.mirrorSym;
}
