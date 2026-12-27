// Side-toolbar windows: middle-click the title bar to shade / unshade, and
// optionally close a window shortly after the pointer leaves it.
const PANELS = [
  ['btn-settings', 'panel-settings'],
  ['btn-toggle-ref-window', 'panel-images'],
  ['btn-toggle-brush-tips', 'panel-brush-tips'],
  ['btn-toggle-layers-window', 'panel-layers'],
  ['btn-toggle-swatches', 'panel-swatches'],
  ['btn-toggle-color-window', 'panel-color']
];
const KEY = 'brute_auto_close_panels';
import { buttonMask } from './penButtons.js';
export const getAutoClose = () => { try { return localStorage.getItem(KEY) === '1'; } catch (_) { return false; } };
export const setAutoClose = (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (_) {} };

export function installPanelBehaviour() {
  const items = PANELS.map(([b, p]) => ({
    btn: document.getElementById(b), panel: document.getElementById(p), armed: false, used: false, timer: 0
  })).filter((i) => i.btn && i.panel);
  let hover = { x: -1, y: -1 };

  let lastShade = 0;
  const shade = (panel) => {
    // One press can arrive both from Android and as a pointer event.
    if (performance.now() - lastShade < 350) return;
    lastShade = performance.now();
    const min = panel.classList.toggle('panel-minimized');
    const b = panel.querySelector('.panel-minimize-btn');
    if (b) { b.innerText = min ? '+' : '_'; b.title = min ? 'Expand window' : 'Minimize window'; }
  };
  const handleAt = (el) => {
    const h = el?.closest?.('.panel-handle');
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

  const cancel = (i) => { clearTimeout(i.timer); i.timer = 0; };
  const busy = (i) => {
    const a = document.activeElement;
    return a && i.panel.contains(a) && a.matches('select, textarea, input[type="text"], input[type="number"], input[type="color"]');
  };
  const schedule = (i) => {
    if (i.timer) return;
    i.timer = setTimeout(() => {
      i.timer = 0;
      if (!getAutoClose() || busy(i)) return;
      i.armed = i.used = false;
      i.panel.classList.add('hidden');
      i.btn.classList.remove('active-tool');
    }, 900);
  };
  // Only windows opened from their toolbar button, and then visited, close.
  items.forEach((i) => i.btn.addEventListener('click', () => {
    cancel(i);
    setTimeout(() => { i.armed = !i.panel.classList.contains('hidden'); i.used = false; }, 0);
  }));

  const watch = (e, pressed) => {
    hover = { x: e.clientX, y: e.clientY };
    if (!getAutoClose()) return;
    for (const i of items) {
      if (!i.armed || i.panel.classList.contains('hidden')) continue;
      const r = i.panel.getBoundingClientRect();
      const inside = i.panel.contains(e.target) || (e.clientX >= r.left - 20 && e.clientX <= r.right + 20 &&
        e.clientY >= r.top - 20 && e.clientY <= r.bottom + 20);
      // Pop-ups and child windows count as still using the panel.
      const popup = !inside && e.target?.closest?.('.ui-panel, .project-context-menu, [id^="modal-"]');
      if (inside) { i.used = true; cancel(i); }
      else if (popup) cancel(i);
      else if (i.used && (pressed || !e.buttons)) schedule(i);
    }
  };
  window.addEventListener('pointermove', (e) => watch(e, false), true);
  window.addEventListener('pointerdown', (e) => watch(e, true), true);
}
