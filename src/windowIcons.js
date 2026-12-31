// Brushes, Layers, Colour and Reference windows shrink to round icons.
// Click (or middle-click) the title bar or the icon to toggle; drag moves.
const ICONS = [['panel-brush-tips', 'B'], ['panel-layers', 'L'], ['panel-color', ''], ['panel-images', 'R'], ['panel-swatches', 'S']];

export function installWindowIcons(app) {
  const panels = [];
  ICONS.forEach(([id, letter]) => {
    const panel = document.getElementById(id);
    if (!panel) return;
    panel.classList.add('iconable');
    const dot = document.createElement('div');
    dot.className = 'panel-dot';
    dot.textContent = letter;
    dot.title = 'Expand window';
    panel.appendChild(dot);
    panels.push(panel);
  });
  const colour = document.querySelector('#panel-color > .panel-dot');
  if (colour) setInterval(() => { if (app.engine) colour.style.background = app.engine.brush.color; }, 250);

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
      Object.assign(press.panel.style, { left: `${press.left + dx}px`, top: `${press.top + dy}px`, right: 'auto', bottom: 'auto' });
    }
  }, true);
  window.addEventListener('pointerup', () => {
    const p = press;
    press = null;
    if (p && !p.moved) app.shadePanel?.(p.panel);
  }, true);
  window.addEventListener('pointercancel', () => { press = null; }, true);
}
