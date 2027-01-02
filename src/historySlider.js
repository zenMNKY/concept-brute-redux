// Undo history scrubber: starts at the right (newest), drag left to step back.
export function installHistorySlider(app) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:50%;bottom:calc(72px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:min(420px,86vw);display:none;align-items:center;gap:8px;padding:6px 10px;z-index:10004;background:var(--win-bg,#333);color:var(--win-fg,#e8e8e8);border:2px solid var(--win-border,#5a5a5a);font-size:10px;font-weight:900;touch-action:none';
  box.innerHTML = '<input type="range" min="0" step="1" class="brutal-range" style="flex:1" aria-label="Undo history"><span></span>';
  document.body.appendChild(box);
  const [range, label] = box.children;
  let timer = 0;
  const hide = () => { box.style.display = 'none'; };
  const sync = () => {
    const e = app.engine;
    range.max = String(e.history.length + e.redoStack.length);
    range.value = String(e.history.length);
    label.textContent = `${range.value}/${range.max}`;
  };
  const keep = () => { clearTimeout(timer); timer = setTimeout(hide, 4000); };
  range.addEventListener('input', () => {
    const e = app.engine;
    const target = Number(range.value);
    let guard = 60;
    while (e.history.length > target && guard--) e.undo();
    while (e.history.length < target && e.redoStack.length && guard--) e.redo();
    label.textContent = `${e.history.length}/${range.max}`;
    keep();
  });
  // Drawing on the canvas closes the bar.
  window.addEventListener('pointerdown', (ev) => {
    if (!box.contains(ev.target) && !ev.target.closest?.('#btn-undo, #btn-redo')) hide();
  }, true);
  const press = (id, action) => {
    const b = document.getElementById(id);
    if (!b) return;
    b.onclick = () => {
      app.engine[action]();
      if (action === 'undo') box.style.display = 'flex';
      sync();
      keep();
    };
  };
  press('btn-undo', 'undo');
  press('btn-redo', 'redo');
}
