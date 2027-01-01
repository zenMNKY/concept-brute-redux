// Side-toolbar windows: middle-click the title bar (or a round window icon)
// to shade / unshade.
const PANELS = [
  ['btn-settings', 'panel-settings'],
  ['btn-toggle-ref-window', 'panel-images'],
  ['btn-toggle-brush-tips', 'panel-brush-tips'],
  ['btn-toggle-layers-window', 'panel-layers'],
  ['btn-toggle-swatches', 'panel-swatches'],
  ['btn-toggle-color-window', 'panel-color']
];
import { buttonMask } from './penButtons.js';

export function installPanelBehaviour(app) {
  const items = PANELS.map(([b, p]) => ({
    btn: document.getElementById(b), panel: document.getElementById(p)
  })).filter((i) => i.btn && i.panel);
  let hover = { x: -1, y: -1 };
  window.addEventListener('pointermove', (e) => { hover = { x: e.clientX, y: e.clientY }; }, true);

  let lastShade = 0;
  const shade = (panel) => {
    // One press can arrive both from Android and as a pointer event.
    if (performance.now() - lastShade < 350) return;
    lastShade = performance.now();
    // Circle windows (iconable) keep the same horizontal centre through the
    // shrink/grow: the round icon forms at the middle of the title bar
    // instead of the window's top-left corner. offsetLeft/offsetTop are in
    // the same layout space as style.left/top, so no zoom conversion needed.
    const circles = panel.classList.contains('iconable');
    const centreX = circles ? panel.offsetLeft + panel.offsetWidth / 2 : 0;
    const topY = circles ? panel.offsetTop : 0;
    const min = panel.classList.toggle('panel-minimized');
    const b = panel.querySelector('.panel-minimize-btn');
    if (b) { b.innerText = min ? '+' : '_'; b.title = min ? 'Expand window' : 'Minimize window'; }
    if (circles) {
      const parent = panel.offsetParent;
      const pw = parent ? parent.clientWidth : window.innerWidth;
      const ph = parent ? parent.clientHeight : window.innerHeight;
      let nx = centreX - panel.offsetWidth / 2;
      let ny = topY;
      nx = Math.round(Math.max(4, Math.min(pw - panel.offsetWidth - 4, nx)));
      ny = Math.round(Math.max(4, Math.min(ph - panel.offsetHeight - 4, ny)));
      Object.assign(panel.style, { left: `${nx}px`, top: `${ny}px`, right: 'auto', bottom: 'auto' });
    }
  };
  if (app) app.shadePanel = shade;
  const handleAt = (el) => {
    const h = el?.closest?.('.panel-handle, .panel-dot');
    const item = h && items.find((i) => i.panel.contains(h));
    return item ? item.panel : null;
  };
  window.addEventListener('pointerdown', (e) => {
    const nib = e.pointerType === 'pen' && e.button === 2 && buttonMask(1) === 4
      && window.Capacitor?.getPlatform?.() === 'android';
    const panel = (e.button === 1 || nib) && handleAt(e.target);
    if (!panel) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    shade(panel);
  }, true);
  window.addEventListener('mousedown', (e) => {
    if (e.button === 1 && handleAt(e.target)) e.preventDefault(); // no autoscroll
  }, true);
  // Android reports a pen's second button natively, not as a pointer event.
  window.__brutePenMiddle = () => {
    const panel = handleAt(document.elementFromPoint(hover.x, hover.y));
    if (panel) shade(panel);
  };

}
