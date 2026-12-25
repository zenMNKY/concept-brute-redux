// Angle + roundness for regular brush tips. Every renderer and the cursor read
// engine.brush.tip, so the shape is applied once, to the tip canvas itself.
const identity = (s) => s.round >= 0.995 && Math.abs(s.angle % 360) < 0.5;
let serial = 0;

export function shapedTip(raw, shape) {
  if (!raw || !raw.getContext || identity(shape)) return raw;
  const key = `${raw._tipVersion || 0}|${shape.angle}|${shape.round}`;
  if (raw._shaped?.key === key) return raw._shaped.canvas;
  const c = document.createElement('canvas');
  c.width = raw.width; c.height = raw.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((-shape.angle * Math.PI) / 180);
  ctx.scale(1, shape.round);
  ctx.drawImage(raw, -c.width / 2, -c.height / 2);
  c._tipVersion = ++serial + 1000;
  c._shapeRaw = raw;
  raw._shaped = { key, canvas: c };
  return c;
}

export function installTipShape(engine) {
  engine.tipShape = { angle: 0, round: 1 };
  let raw = engine.brush.tip;
  Object.defineProperty(engine.brush, 'tip', {
    enumerable: true,
    configurable: true,
    get: () => shapedTip(raw, engine.tipShape),
    set: (v) => { raw = v?._shapeRaw || v; }
  });
}

export function setTipShape(engine, angle, round) {
  if (!engine?.tipShape) return;
  engine.tipShape.angle = Number.isFinite(angle) ? angle : 0;
  engine.tipShape.round = Number.isFinite(round) ? Math.max(0.05, Math.min(1, round)) : 1;
}
