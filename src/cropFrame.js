// Export crop frame: a rectangle in canvas space that Quick Export is limited to.
// While editing, the outside is darkened; afterwards an optional dashed outline
// stays visible and follows pan, zoom and rotation.
const PRESETS = [['SCREEN', 0], ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16], ['A4', 210 / 297]];
const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const NS = 'http://www.w3.org/2000/svg';
const MIN = 16;

const token = (c) => `var(--accent-${c === '#F15B85' ? 'red' : 'blue'}, ${c})`;

export function installCropFrame(app) {
  const row = document.querySelector('#panel-images .ref-bw-row');
  if (!row) return { bounds: () => null };
  const engine = () => app.engine;
  const key = () => `brute_crop_${app.currentProjectId || 'default'}`;

  let state = null, loaded = null, editing = false, locked = true, last = '', raf = 0;
  let svg = null, bar = null, dim, hole, outline, handles = [], sizeLabel, lockBtn;

  function load() {
    if (loaded === key()) return;
    loaded = key();
    editing = false;
    try { state = JSON.parse(localStorage.getItem(loaded)); } catch (_) { state = null; }
    update();
  }
  const save = () => {
    try {
      if (state) localStorage.setItem(key(), JSON.stringify(state));
      else localStorage.removeItem(key());
    } catch (_) {}
  };

  const button = (text, onclick, cls = 'mini-btn') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.onclick = (e) => { e.stopPropagation(); onclick(); };
    return b;
  };
  // ON/OFF row like the camera one, then the frame colour.
  const switchRow = document.createElement('div');
  switchRow.className = 'ref-camera-slot crop-slot';
  switchRow.title = 'Click row to open crop frame options. ON/OFF shows the frame (Shift+F)';
  switchRow.onclick = () => { load(); if (editing) done(); else edit(); };
  switchRow.innerHTML = '<span class="ref-camera-label"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 2v16h16M2 6h16v16"/></svg><span>FRAME</span></span>';
  const eyeBtn = button('OFF', () => toggle(), 'gi-toggle-btn ref-camera-toggle-btn');
  switchRow.appendChild(eyeBtn);
  const colours = document.createElement('div');
  colours.className = 'crop-colours';
  const swatches = ['#F15B85', '#0071BD'].map((c) => {
    const b = button('', () => { colour = c; try { localStorage.setItem('brute_crop_colour', c); } catch (_) {} paint(); }, 'crop-colour');
    b.style.background = token(c);
    b.title = c === '#F15B85' ? 'Red frame' : 'Blue frame';
    b.setAttribute('aria-label', b.title);
    colours.appendChild(b);
    return b;
  });
  const separator = document.createElement('hr');
  separator.style.cssText = 'border:0;border-top:2px solid var(--win-border,#5a5a5a);margin:5px 2px;';
  row.after(switchRow, separator);
  let colour = '#0071BD';
  try { colour = localStorage.getItem('brute_crop_colour') || colour; } catch (_) {}
  function paint() {
    document.documentElement.style.setProperty('--crop-colour', token(colour));
    swatches.forEach((b, i) => b.classList.toggle('picked', ['#F15B85', '#0071BD'][i] === colour));
  }
  function toggle() {
    load();
    if (!state) { preset(window.screen.width / window.screen.height); state.show = true; }
    else state.show = !state.show;
    save();
    update();
  }
  paint();

  const world = (e) => {
    const r = engine().getContainerRect();
    const p = engine()._screenToWorld(e.clientX - (r.left || 0), e.clientY - (r.top || 0));
    return { x: p.wx, y: p.wy };
  };

  function build() {
    if (svg) return;
    svg = document.createElementNS(NS, 'svg');
    svg.id = 'crop-frame-overlay';
    const el = (name, cls) => { const n = document.createElementNS(NS, name); n.setAttribute('class', cls); svg.appendChild(n); return n; };
    dim = el('path', 'crop-dim');
    hole = el('polygon', 'crop-hole');
    outline = el('polygon', 'crop-outline');
    handles = HANDLES.map((h) => {
      const n = el('rect', 'crop-handle');
      n.setAttribute('width', 16);
      n.setAttribute('height', 16);
      drag(n, (start, now, from) => resize(from, h, now));
      return n;
    });
    // Dragging the darkened area moves the frame.
    drag(dim, (start, now, from) => { state.x = from.x + now.x - start.x; state.y = from.y + now.y - start.y; });
    hole.addEventListener('pointerdown', (e) => { if (e.button === 0) e.stopPropagation(); });
    engine().uiLayer.appendChild(svg);
  }

  function drag(node, apply) {
    let start = null, from = null;
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return; // pen pan / zoom buttons pass through
      e.stopPropagation();
      e.preventDefault();
      start = world(e);
      from = { ...state };
      node.setPointerCapture(e.pointerId);
    });
    node.addEventListener('pointermove', (e) => {
      if (!start) return;
      apply(start, world(e), from);
      update();
    });
    const end = () => { if (start) { start = null; save(); } };
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
  }

  // Drag a corner or edge; the opposite side stays where it is.
  function resize(from, [hx, hy], p) {
    const ax = from.x + (hx < 0 ? from.w : 0), ay = from.y + (hy < 0 ? from.h : 0);
    let w = hx ? Math.max(MIN, (p.x - ax) * hx) : from.w;
    let h = hy ? Math.max(MIN, (p.y - ay) * hy) : from.h;
    if (locked) {
      const aspect = from.w / from.h;
      if (hx && (!hy || w / aspect >= h)) h = w / aspect;
      else w = h * aspect;
    }
    state.w = w;
    state.h = h;
    state.x = hx ? (hx > 0 ? ax : ax - w) : from.x + (from.w - w) / 2;
    state.y = hy ? (hy > 0 ? ay : ay - h) : from.y + (from.h - h) / 2;
  }

  function preset(ratio) {
    build();
    buildBar();
    const e = engine(), r = e.getContainerRect();
    let w, h;
    if (!ratio) { // the device screen, pixel for pixel
      const dpr = window.devicePixelRatio || 1;
      w = Math.round(window.screen.width * dpr);
      h = Math.round(window.screen.height * dpr);
    } else {
      const maxW = (r.width * 0.7) / e.zoom, maxH = (r.height * 0.7) / e.zoom;
      w = Math.min(maxW, maxH * ratio);
      h = w / ratio;
    }
    const c = state ? { x: state.x + state.w / 2, y: state.y + state.h / 2 }
      : (() => { const m = e._screenToWorld(r.width / 2, r.height / 2); return { x: m.wx, y: m.wy }; })();
    state = { x: c.x - w / 2, y: c.y - h / 2, w, h, show: state ? state.show : true };
    save();
    update();
  }

  function buildBar() {
    if (bar) return;
    bar = document.createElement('div');
    bar.id = 'crop-bar';
    PRESETS.forEach(([label, ratio]) => bar.appendChild(button(label, () => preset(ratio))));
    lockBtn = button('', () => { locked = !locked; drawLock(); });
    sizeLabel = document.createElement('span');
    bar.append(lockBtn, button('CLEAR', () => { state = null; save(); done(); }), button('DONE', () => done()), sizeLabel);
    engine().uiLayer.appendChild(bar);
    drawLock();
  }
  function drawLock() {
    lockBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><rect x="4" y="11" width="16" height="11"/><path d="${locked ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 8-1'}"/></svg>`;
    lockBtn.title = locked ? 'Aspect ratio locked' : 'Aspect ratio free';
    lockBtn.setAttribute('aria-label', lockBtn.title);
  }

  function edit() {
    build();
    buildBar();
    editing = true;
    if (!state) preset(window.screen.width / window.screen.height); // screen shape, fitted to the view
    update();
  }
  function done() {
    editing = false;
    update();
  }

  function draw() {
    const e = engine();
    const { x, y, w, h } = state;
    const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => e._worldToScreen(a, b));
    const r = e.getContainerRect();
    const text = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const signature = `${text}|${r.width}x${r.height}|${editing}`;
    if (signature === last) return;
    last = signature;
    outline.setAttribute('points', text);
    hole.setAttribute('points', text);
    dim.setAttribute('d', `M0 0H${r.width}V${r.height}H0Z M${text.replace(/ /g, 'L')}Z`);
    HANDLES.forEach(([hx, hy], i) => {
      const p = e._worldToScreen(x + (w * (hx + 1)) / 2, y + (h * (hy + 1)) / 2);
      handles[i].setAttribute('x', p.x - 8);
      handles[i].setAttribute('y', p.y - 8);
    });
    sizeLabel.textContent = `${Math.round(w)} × ${Math.round(h)}`;
  }

  function update() {
    const visible = !!state && (editing || state.show);
    switchRow.classList.toggle('is-on', editing);
    const on = !!state?.show;
    eyeBtn.textContent = on ? 'ON' : 'OFF';
    eyeBtn.classList.toggle('active', on);
    eyeBtn.setAttribute('aria-pressed', String(on));
    if (bar) bar.style.display = editing ? 'flex' : 'none';
    cancelAnimationFrame(raf);
    if (!visible) { if (svg) svg.style.display = 'none'; return; }
    build();
    buildBar();
    if (colours.parentNode !== bar) bar.appendChild(colours);
    bar.style.display = editing ? 'flex' : 'none';
    svg.style.display = '';
    svg.classList.toggle('editing', editing);
    last = '';
    const tick = () => {
      if (loaded !== key()) { loaded = null; load(); return; }
      draw();
      raf = requestAnimationFrame(tick);
    };
    tick();
  }

  // The project id is known only after start-up.
  setTimeout(load, 1500);
  switchRow.addEventListener('pointerenter', load);

  return {
    toggle,
    // The frame while it is on screen, else null.
    shown() {
      load();
      return state && (state.show || editing) ? { x: state.x, y: state.y, w: state.w, h: state.h } : null;
    },
    // Region for Quick Export, or null for the whole document.
    bounds() {
      load();
      if (!state) return null;
      return { x: Math.round(state.x), y: Math.round(state.y), w: Math.max(1, Math.round(state.w)), h: Math.max(1, Math.round(state.h)) };
    }
  };
}
