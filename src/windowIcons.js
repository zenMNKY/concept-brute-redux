// Brushes, Layers, Colour and Reference windows shrink to round icons.
// Click (or middle-click) the title bar or the icon to toggle; drag moves.
// Minimized dots (panel-dot) will not overlap each other.

const ICON_SVGS = {
  'panel-brush-tips': `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" stroke-linejoin="miter"><path d="m12 19 7-7 3 3-7 7-3-3z"/><path d="m18 13-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/></svg>`,
  'panel-layers': `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" stroke-linejoin="miter"><path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/></svg>`,
  'panel-color': `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" stroke-linejoin="miter"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/></svg>`,
  'panel-images': `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" stroke-linejoin="miter"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>`,
  'panel-swatches': `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" stroke-linejoin="miter"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,
};

const PANEL_IDS = ['panel-brush-tips', 'panel-layers', 'panel-color', 'panel-images', 'panel-swatches'];
const DOT_SIZE = 42; // px
const GAP = 6; // px between dots

function layoutDots(app) {
  const panels = PANEL_IDS.map(id => document.getElementById(id)).filter(Boolean);
  const minimized = panels.filter(p => p.classList.contains('panel-minimized') && !p.classList.contains('hidden'));
  if (minimized.length === 0) return;

  // Get the container bounds (viewport)
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // We'll arrange dots in a vertical stack on the right side, bottom-aligned
  // Start from bottom-right corner
  let x = vw - DOT_SIZE - 12;
  let y = vh - DOT_SIZE - 12;

  // Sort by panel ID for consistent ordering
  minimized.sort((a, b) => a.id.localeCompare(b.id));

  for (const panel of minimized) {
    const dot = panel.querySelector('.panel-dot');
    if (dot) {
      dot.style.left = `${x}px`;
      dot.style.top = `${y}px`;
      dot.style.position = 'fixed';
      dot.style.zIndex = '10000';
    }
    y -= DOT_SIZE + GAP;
    // If we run out of vertical space, wrap to the left
    if (y < 12) {
      x -= DOT_SIZE + GAP;
      y = vh - DOT_SIZE - 12;
    }
  }
}

export function installWindowIcons(app) {
  const panels = [];
  PANEL_IDS.forEach(id => {
    const panel = document.getElementById(id);
    if (!panel) return;
    panel.classList.add('iconable');
    const dot = document.createElement('div');
    dot.className = 'panel-dot';
    dot.innerHTML = ICON_SVGS[id] || '';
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
    // After toggling, re-layout dots
    setTimeout(() => layoutDots(app), 0);
  }, true);

  window.addEventListener('pointercancel', () => { press = null; }, true);

  // Re-layout on window resize
  window.addEventListener('resize', () => layoutDots(app));
  // Expose layout function for external calls
  app.layoutWindowDots = () => layoutDots(app);
}