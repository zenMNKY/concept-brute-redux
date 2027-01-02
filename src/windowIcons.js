// Brushes, Layers, Colour and Reference windows shrink to round icons.
// Click (or middle-click) the title bar or the icon to toggle; drag moves.
// Each round icon reuses the SVG from the window's vertical toolbar button;
// the Colour window shows just the current brush colour instead.
const ICONS = [
  ['panel-brush-tips', 'btn-toggle-brush-tips'],
  ['panel-layers', 'btn-toggle-layers-window'],
  ['panel-color', null], // colour dot: plain current-colour circle
  ['panel-images', 'btn-toggle-ref-window'],
  ['panel-swatches', 'btn-toggle-swatches']
];

// Pushes round icons apart like rigid balls. balls: [{x, y}] top-left corners,
// d: diameter, held: the dragged ball (moves only if the others are stuck).
export function separate(balls, d, w, h, held) {
  const clampX = (v) => Math.max(0, Math.min(w - d, v));
  const clampY = (v) => Math.max(0, Math.min(h - d, v));
  balls.forEach((b) => { b.x = clampX(b.x); b.y = clampY(b.y); });
  for (let pass = 0; pass < 60; pass++) {
    let hit = false;
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i], b = balls[j];
        let dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
        if (dist >= d - 0.5) continue;
        hit = true;
        if (dist < 0.01) { dx = a.x < w / 2 ? 1 : -1; dy = 0; dist = 0; } else { dx /= dist; dy /= dist; }
        const push = d - dist;
        // After a few passes the held ball gives way too, for walls and corners.
        const wa = a === held && pass < 20 ? 0 : b === held && pass < 20 ? 1 : 0.5;
        a.x = clampX(a.x - dx * push * wa); a.y = clampY(a.y - dy * push * wa);
        b.x = clampX(b.x + dx * push * (1 - wa)); b.y = clampY(b.y + dy * push * (1 - wa));
      }
    }
    if (!hit) break;
  }
}

export function installWindowIcons(app) {
  const panels = [];
  ICONS.forEach(([id, toolbarBtnId]) => {
    const panel = document.getElementById(id);
    if (!panel) return;
    panel.classList.add('iconable');
    const dot = document.createElement('div');
    dot.className = 'panel-dot';
    dot.title = 'Expand window';
    if (toolbarBtnId) {
      const svg = document.getElementById(toolbarBtnId)?.querySelector('svg');
      if (svg) dot.appendChild(svg.cloneNode(true));
    }
    panel.appendChild(dot);
    panels.push(panel);
  });
  const colour = document.querySelector('#panel-color > .panel-dot');
  if (colour) setInterval(() => { if (app.engine) colour.style.background = app.engine.brush.color; }, 250);

  const collide = (heldPanel) => {
    const icons = panels.filter((p) => p.classList.contains('panel-minimized') && !p.classList.contains('hidden') && p.offsetWidth);
    if (!icons.length) return;
    const balls = icons.map((el) => ({ el, x: el.offsetLeft, y: el.offsetTop }));
    const parent = icons[0].offsetParent;
    separate(balls, icons[0].offsetWidth + 1, parent?.clientWidth || window.innerWidth,
      parent?.clientHeight || window.innerHeight, balls.find((b) => b.el === heldPanel));
    balls.forEach((b) => {
      if (Math.abs(b.x - b.el.offsetLeft) < 1 && Math.abs(b.y - b.el.offsetTop) < 1) return;
      Object.assign(b.el.style, { left: `${Math.round(b.x)}px`, top: `${Math.round(b.y)}px`, right: 'auto', bottom: 'auto' });
    });
  };
  // Covers shading, reopening and restored layouts, however they are triggered.
  let queued = 0;
  const later = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(() => collide()); };
  const watch = new MutationObserver(later);
  panels.forEach((p) => watch.observe(p, { attributes: true, attributeFilter: ['class'] }));
  window.addEventListener('resize', later);
  later();

  let press = null;
  window.addEventListener('pointerdown', (e) => {
    press = null;
    if (e.button !== 0) return;
    const grip = e.target.closest?.('.iconable > .panel-handle, .panel-dot');
    if (!grip || e.target.closest('button, input, select, textarea')) return;
    const panel = grip.parentElement;
    press = { panel, x: e.clientX, y: e.clientY, left: panel.offsetLeft, top: panel.offsetTop, dot: grip.classList.contains('panel-dot'), moved: false };
    if (press.dot) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!press) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.hypot(dx, dy) > 8) press.moved = true;
    if (press.dot && press.moved) {
      // Move in small steps so a fast drag cannot jump through another icon.
      const el = press.panel;
      const fromX = el.offsetLeft, fromY = el.offsetTop;
      const toX = press.left + dx, toY = press.top + dy;
      const steps = Math.max(1, Math.ceil(Math.hypot(toX - fromX, toY - fromY) / 10));
      for (let i = 1; i <= steps; i++) {
        Object.assign(el.style, { left: `${fromX + ((toX - fromX) * i) / steps}px`, top: `${fromY + ((toY - fromY) * i) / steps}px`, right: 'auto', bottom: 'auto' });
        collide(el);
      }
    }
  }, true);
  window.addEventListener('pointerup', () => {
    const p = press;
    press = null;
    if (p && !p.moved) app.shadePanel?.(p.panel);
  }, true);
  window.addEventListener('pointercancel', () => { press = null; }, true);
}
