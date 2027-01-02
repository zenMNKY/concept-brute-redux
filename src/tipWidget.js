// Photoshop-style angle / roundness control drawn over the brush tip preview.
// Red dot rotates; either blue dot squeezes. Works for both brush kinds.
import { setTipShape, shapedTip } from './tipShape.js';
import { getMyPaintSetting } from './myPaintBrushes.js';
import { gradientOn } from './gradientData.js';

const NS = 'http://www.w3.org/2000/svg';

export function installTipWidget(app) {
  const box = document.getElementById('tip-editor-container');
  const editor = document.getElementById('tip-editor-canvas');
  if (!box || !editor) return { sync() {} };
  if (getComputedStyle(box).position === 'static') box.style.position = 'relative';

  const preview = document.createElement('canvas');
  preview.id = 'tip-editor-preview'; // shares the theme filter with the editor canvas
  preview.width = preview.height = 128;
  preview.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none;z-index:4;';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5;';
  const make = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    svg.appendChild(n);
    return n;
  };
  const line = { stroke: '#8a8a8a', 'stroke-width': 0.6, fill: 'none', style: 'mix-blend-mode:difference' };
  make('line', { x1: 0, y1: 50, x2: 100, y2: 50, ...line });
  make('line', { x1: 50, y1: 0, x2: 50, y2: 100, ...line });
  const ring = make('ellipse', { cx: 50, cy: 50, rx: 42, ry: 42, ...line, 'stroke-width': 0.9 });
  const label = make('text', { x: 97, y: 9, 'text-anchor': 'end', 'font-size': 7, 'font-weight': 700, fill: '#8a8a8a' });
  const dot = (fill) => make('circle', { r: 4, stroke: '#fff', 'stroke-width': 1.4, style: `fill:${fill};pointer-events:all;cursor:grab;touch-action:none` });
  const rotator = dot('var(--accent-red, #F15B85)'), blueA = dot('var(--accent-blue, #0071BD)'), blueB = dot('var(--accent-blue, #0071BD)');
  box.append(preview, svg);

  const activeMyb = () => {
    const tm = app.tipManager;
    return tm?.activeBrushKind === 'mypaint' ? tm.getActiveMyPaintBrush?.() : null;
  };
  const read = () => {
    const myb = activeMyb();
    if (myb) {
      const a = getMyPaintSetting(myb, 'elliptical_dab_angle', 90);
      return { angle: ((180 - (a % 180)) % 180) + (myb.tipFlip ? 180 : 0), round: 1 / Math.max(1, getMyPaintSetting(myb, 'elliptical_dab_ratio', 1)) };
    }
    const t = app.tipManager?.getActiveTip?.();
    return { angle: t?.tipAngle || 0, round: t?.tipRound ?? 1 };
  };

  let drag = null;
  let frame = 0;
  const draw = (v) => {
    if (app.tipManager?.isEraser) { // erasing works on the plain tip
      svg.style.display = preview.style.display = 'none';
      editor.style.opacity = '1';
      return;
    }
    svg.style.display = '';
    const m = activeMyb();
    if (m) editor.classList.toggle('color-tip', gradientOn(m));
    const rad = (v.angle * Math.PI) / 180, R = 42;
    const ax = Math.cos(rad), ay = -Math.sin(rad);
    ring.setAttribute('ry', String(R * v.round));
    ring.setAttribute('transform', `rotate(${-v.angle} 50 50)`);
    const put = (n, x, y) => { n.setAttribute('cx', x); n.setAttribute('cy', y); };
    put(rotator, 50 + ax * R, 50 + ay * R);
    put(blueA, 50 - ay * R * v.round, 50 + ax * R * v.round);
    put(blueB, 50 + ay * R * v.round, 50 - ax * R * v.round);
    label.textContent = `${Math.round(v.angle)}°`;

    const t = activeMyb() ? null : app.tipManager?.getActiveTip?.();
    const shaped = t?.canvas ? shapedTip(t.canvas, v) : null;
    const show = !!shaped && shaped !== t.canvas;
    preview.style.display = show ? 'block' : 'none';
    editor.style.opacity = show ? '0' : '1';
    if (show) {
      const ctx = preview.getContext('2d');
      ctx.clearRect(0, 0, 128, 128);
      ctx.drawImage(shaped, 0, 0, 128, 128);
    }
  };

  const apply = (v, done) => {
    const myb = activeMyb();
    if (myb) {
      // Live, at most once per frame, so the gradient turns with the widget.
      cancelAnimationFrame(frame);
      const commit = () => {
        const s = app.myPaintSettings;
        myb.tipFlip = v.angle >= 180;
        s._setSetting(myb, 'elliptical_dab_angle', (180 - (v.angle % 180)) % 180);
        s._setSetting(myb, 'elliptical_dab_ratio', Math.min(10, 1 / v.round));
        delete myb._stamp;
        s._apply(myb);
      };
      if (done) commit(); else frame = requestAnimationFrame(commit);
      return;
    }
    const t = app.tipManager?.getActiveTip?.();
    if (!t) return;
    t.tipAngle = v.angle;
    t.tipRound = v.round;
    t._settingsDirty = true;
    setTipShape(app.engine, v.angle, v.round);
    app.engine?._updateBrushCursor?.();
    if (done) app.tipManager._scheduleSaveToStorage();
  };

  const move = (e) => {
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100 - 50;
    const y = ((e.clientY - r.top) / r.height) * 100 - 50;
    const v = drag.value;
    if (drag.rotate) {
      v.angle = Math.round((Math.atan2(-y, x) * 180 / Math.PI + 360) % 360);
      const quarter = Math.round(v.angle / 90) * 90;
      if (Math.abs(v.angle - quarter) <= 10) v.angle = quarter % 360; // snap
    } else {
      const rad = (v.angle * Math.PI) / 180;
      v.round = Math.max(0.1, Math.min(1, Math.abs(x * Math.sin(rad) + y * Math.cos(rad)) / 42));
    }
    draw(v);
    apply(v, false);
  };
  [rotator, blueA, blueB].forEach((n) => {
    n.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      drag = { id: e.pointerId, rotate: n === rotator, value: read() };
      try { n.setPointerCapture(e.pointerId); } catch (_) {}
    });
    n.addEventListener('pointermove', (e) => { if (drag?.id === e.pointerId) move(e); });
    const end = (e) => {
      if (drag?.id !== e.pointerId) return;
      const v = drag.value;
      drag = null;
      apply(v, true);
    };
    n.addEventListener('pointerup', end);
    n.addEventListener('pointercancel', end);
  });
  if (app.tipManager) app.tipManager.onEraserToggle = () => draw(read());

  const sync = () => { if (!drag) draw(read()); };
  sync();
  return { sync };
}
