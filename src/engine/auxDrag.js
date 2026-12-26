// Middle button = pan, right button = zoom, for mice, pens and tablets
// (including Wacom-style devices on Android phones). Buttons are read from
// the pointer's button state on every event, because pens often press a
// barrel button while hovering or with the tip already down, which never
// produces a fresh pointerdown.
import { TOOLS } from '../constants.js';

const UI = '.ui-panel, .tool-btn, .brutal-btn, button, input, select, textarea, #top-bar, #top-bar-ref, #side-toolbar, #selection-mode-toolbar';

const modeFromButtons = (b) => ((b & 4) ? 'pan' : (b & 2) ? 'zoom' : null);

// Android button state -> web mask. The button by the nib (stylus primary) acts
// as middle (4), the upper one (stylus secondary) as right (2).
const nativeMask = (s) => ((s & (32 | 4)) ? 4 : (s & (64 | 2)) ? 2 : 0);
// On Android the WebView reports the nib button as "right", so a pen's own
// button bits there always mean the nib button.
const onAndroid = () => window.Capacitor?.getPlatform?.() === 'android';
const penMask = (e, mask) => (e.pointerType === 'pen' && onAndroid() && (mask & 6) ? 4 : mask);

export function installAuxDrag(engine) {
  let drag = null;
  let nativeHeld = 0; // web-style mask of the pen button Android reports

  // Called by the Android shell: the WebView drops this button while hovering.
  window.__bruteNativeButtons = (state) => {
    const next = nativeMask(Number(state) || 0);
    console.log(`[PEN] android buttons=${state} -> ${next === 4 ? 'pan' : next === 2 ? 'zoom' : 'none'}`);
    if (next === 4 && nativeHeld !== 4) window.__brutePenMiddle?.(); // shade a window under the pen
    nativeHeld = next;
    if (!next && drag && !drag.byButtonOnly) finish();
  };

  const swallow = (e) => {
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };

  const onCanvas = (e) => e.target instanceof Element &&
    engine.container.contains(e.target) && !e.target.closest(UI);

  const finish = () => {
    if (!drag) return;
    drag = null;
    engine.app?._onPanZoomEnd?.();
    engine.saveViewport?.();
  };

  const start = (e, mode, byButtonOnly) => {
    if (engine.lazyMouse?.isDragging) engine.lazyMouse.cancelStroke?.();
    if (engine.isDrawing) engine._endStroke({ pointerType: e.pointerType, _skipLazyCoords: true });
    engine.activePointers.delete(e.pointerId);
    engine._pointerTimes.delete(e.pointerId);
    engine.isMouseDown = false;
    engine._activeStrokePointerId = null;
    engine._activeStrokePointerType = null;
    drag = { id: e.pointerId, mode, byButtonOnly, x: e.clientX, y: e.clientY, anchor: { x: e.clientX, y: e.clientY } };
    engine.app?._onPanZoomStart?.();
  };

  const move = (e) => {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.mode === 'pan') {
      engine.pan.x += dx;
      engine.pan.y += dy;
      engine.refresh();
    } else if (drag.mode === 'zoom' && dy) {
      engine.setZoom(engine.zoom * Math.exp(-dy * 0.01), drag.anchor.x, drag.anchor.y, true);
    }
  };

  const handle = (e) => {
    if (e.pointerType === 'touch') return;
    if (drag && e.pointerId !== drag.id) {
      if (e.type !== 'pointerdown') return;
      finish();
    }
    const ended = e.type === 'pointerup' || e.type === 'pointercancel';

    if (drag) {
      swallow(e);
      if (e.type === 'pointercancel') { finish(); return; }
      // Some devices report only `button`, never `buttons`: end those on lift.
      if (drag.byButtonOnly) {
        if (ended) finish(); else move(e);
        return;
      }
      const mode = modeFromButtons((e.pointerType === 'pen' && nativeHeld) || penMask(e, e.buttons));
      if (!mode) {
        // Button released with the tip still down: ignore until it lifts,
        // so no stray stroke starts.
        if (e.buttons && !ended) { drag.mode = 'idle'; return; }
        finish();
        return;
      }
      if (mode !== drag.mode) {
        drag.mode = mode;
        drag.anchor = { x: e.clientX, y: e.clientY };
        drag.x = e.clientX;
        drag.y = e.clientY;
      }
      move(e);
      return;
    }

    if (ended || !onCanvas(e)) return;
    let mode = modeFromButtons((e.pointerType === 'pen' && nativeHeld) || penMask(e, e.buttons));
    let byButtonOnly = false;
    if (!mode && e.type === 'pointerdown' && (e.button === 1 || e.button === 2)) {
      mode = e.button === 1 || (e.pointerType === 'pen' && onAndroid()) ? 'pan' : 'zoom';
      byButtonOnly = true;
    }
    if (!mode) return;
    // Right click still cancels an active lasso.
    if (mode === 'zoom' && engine.brush?.type === TOOLS.LASSO && engine.lassoPath?.length) return;
    swallow(e);
    start(e, mode, byButtonOnly);
  };

  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    window.addEventListener(type, handle, { capture: true, passive: false });
  }
  window.addEventListener('blur', finish);
}
