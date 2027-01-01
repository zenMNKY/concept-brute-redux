// Filters drawer in the Colour window: Blur, Sharp, Level, HSV. Previewed live
// on the active layer (inside the selection, if any); APPLY makes one undo step.
import { densify, getProtect, setProtect } from './mixTune.js';
import { captureLayerSnapshot } from './engine/backupPool.js';
import { hasActivePaintMask, applySelectionMaskToCtx } from './tools/selection.js';

const FILTERS = {
  blur: { label: 'BLUR', sliders: [['radius', 'RADIUS', 0, 100, 0, 'px']] },
  sharp: { label: 'SHARP', sliders: [['amount', 'AMOUNT', 0, 300, 0, '%'], ['radius', 'RADIUS', 1, 50, 2, 'px'], ['threshold', 'THRESHOLD', 0, 100, 0, '']] },
  level: { label: 'LEVEL', sliders: [['inBlack', 'INPUT BLACK', 0, 253, 0, ''], ['gamma', 'MIDTONES (GAMMA ×100)', 10, 300, 100, ''], ['inWhite', 'INPUT WHITE', 2, 255, 255, ''],
    ['outBlack', 'OUTPUT BLACK', 0, 255, 0, ''], ['outWhite', 'OUTPUT WHITE', 0, 255, 255, ''], ['brightness', 'BRIGHTNESS', -150, 150, 0, ''], ['contrast', 'CONTRAST', -50, 100, 0, '']] },
  hsv: { label: 'HSV', sliders: [['hue', 'HUE', -180, 180, 0, '°'], ['sat', 'SATURATION', -100, 100, 0, ''], ['val', 'VALUE', -100, 100, 0, ''], ['temp', 'TEMP', -100, 100, 0, ''], ['tint', 'TINT', -100, 100, 0, ''], ['density', 'DENSITY', -100, 100, 0, '']] }
};
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

// Anti-alias like CSP's Smoothing: soften only the pixels on hard edges.
function smoothEdges(image) {
  const { width: w, height: h, data: d } = image, src = new Uint8ClampedArray(d);
  const weights = [1, 2, 1, 2, 4, 2, 1, 2, 1];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      let a = 0, r = 0, g = 0, b = 0, lo = 255, hi = 0, loC = 765, hiC = 0;
      for (let k = 0; k < 9; k++) {
        const j = i + (((k / 3) | 0) - 1) * w * 4 + ((k % 3) - 1) * 4, al = src[j + 3], m = weights[k];
        a += al * m; r += src[j] * al * m; g += src[j + 1] * al * m; b += src[j + 2] * al * m;
        lo = Math.min(lo, al); hi = Math.max(hi, al);
        if (al > 8) { const c = src[j] + src[j + 1] + src[j + 2]; loC = Math.min(loC, c); hiC = Math.max(hiC, c); }
      }
      if ((hi - lo < 24 && hiC - loC < 48) || !a) continue;
      d[i] = r / a; d[i + 1] = g / a; d[i + 2] = b / a; d[i + 3] = a / 16;
    }
  }
}

const isNeutral = (id, v) => (id === 'blur' ? v.radius <= 0 && !v.smooth : id === 'sharp' ? v.amount <= 0
  : FILTERS[id].sliders.every(([k, , , , def]) => v[k] === def));

// Levels first, then "modern" Brightness/Contrast (keeps black and white fixed).
function levelLut(v) {
  const lut = new Uint8ClampedArray(256);
  const gamma = Math.pow(2, -v.brightness / 100), k = 1 + v.contrast / 100;
  for (let i = 0; i < 256; i++) {
    const span = Math.max(2, v.inWhite - v.inBlack);
    const inX = Math.min(1, Math.max(0, (i - v.inBlack) / span));
    const levelled = (v.outBlack + Math.pow(inX, 100 / v.gamma) * (v.outWhite - v.outBlack)) / 255;
    let x = Math.pow(levelled, gamma);
    x = x < 0.5 ? 0.5 * Math.pow(2 * x, k) : 1 - 0.5 * Math.pow(2 * (1 - x), k);
    lut[i] = Math.round(x * 255);
  }
  return lut;
}

function adjustLevel(d, v) {
  const lut = levelLut(v);
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]];
  }
}

function adjustHsv(d, v) {
  const temp = (v.temp / 100) * 0.25, tint = (v.tint / 100) * 0.2;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    let r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const max = Math.max(r, g, b), c = max - Math.min(r, g, b);
    let h = 0;
    if (c) h = max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    let s = max ? c / max : 0, val = max;
    h = (h + v.hue / 60 + 6) % 6;
    s = Math.min(1, s * (1 + v.sat / 100));
    val = v.val < 0 ? val * (1 + v.val / 100) : val + (1 - val) * (v.val / 100);
    const f = (n) => { const k = (n + h) % 6; return val - val * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    r = f(5) * (1 + temp); g = f(3) * (1 - tint); b = f(1) * (1 - temp);
    if (v.density) {
      const rgb = densify([Math.min(1, Math.max(0, r)), Math.min(1, Math.max(0, g)), Math.min(1, Math.max(0, b))], v.density * 0.006);
      r = rgb[0]; g = rgb[1]; b = rgb[2];
    }
    d[i] = clamp(r * 255); d[i + 1] = clamp(g * 255); d[i + 2] = clamp(b * 255);
  }
}

const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

export function installFilters(app) {
  const header = document.getElementById('btn-toggle-texture');
  const textureDrawer = document.getElementById('texture-settings');
  if (!header || !textureDrawer) return { cancel() {} };

  const button = document.createElement('button');
  button.id = 'btn-filters';
  button.type = 'button';
  button.className = 'mini-btn';
  button.title = 'Filters';
  button.setAttribute('aria-label', 'Filters');
  button.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="9" r="6"/><circle cx="15" cy="15" r="6"/></svg>';
  header.before(button);

  const drawer = document.createElement('div');
  drawer.id = 'filter-settings';
  drawer.className = 'hidden';
  drawer.innerHTML = '<div class="flt-tabs"></div><div class="flt-sliders"></div><div class="flt-actions">'
    + '<button type="button" class="mini-btn" data-act="cancel">RESET</button>'
    + '<button type="button" class="mini-btn" data-act="apply">APPLY</button></div>';
  textureDrawer.after(drawer);

  let active = 'blur', values = {}, session = null, timer = null, hidTexture = false;
  const defaults = () => Object.fromEntries(FILTERS[active].sliders.map(([k, , , , def]) => [k, def]));
  const engine = () => app.engine;

  // Untouched copies of the layer, taken when a slider first moves.
  function begin() {
    const e = engine(), layer = e.activeLayer;
    if (!layer) { app._showToolbarToast?.('Pick a paint layer first'); return null; }
    if (e.floatingSelection) { app._showToolbarToast?.('Apply the transform first'); return null; }
    e.flushPendingGpuCommits?.();
    const scale = e.isStatic ? e.dpiScale || 1 : 1;
    const session_ = { layer, scale, tiles: new Map() };
    e.chunks.forEach((chunk, id) => {
      const cv = chunk.canvases[layer];
      if (!cv?.width || chunk.isEmpty?.[layer]) return;
      addTile(session_, chunk, id);
    });
    app._pauseAutosaveForModal = true;
    return session_;
  }

  function addTile(s, chunk, id) {
    if (s.tiles.has(id)) return;
    const cv = chunk.canvases[s.layer];
    const source = makeCanvas(cv.width, cv.height);
    const sctx = source.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(cv, 0, 0);
    s.tiles.set(id, { id, chunk, source, data: sctx.getImageData(0, 0, cv.width, cv.height), wasEmpty: !!chunk.isEmpty?.[s.layer] });
  }

  // Blur spills into neighbouring chunks, so those join the session too.
  function addNeighbours(s, radius) {
    const e = engine();
    if (e.isStatic) return;
    const reach = Math.ceil(radius * 2);
    for (const t of [...s.tiles.values()]) {
      if (t.wasEmpty) continue;
      const { width: w, height: h, data } = t.data;
      const painted = (x0, y0, x1, y1) => {
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) if (data[(y * w + x) * 4 + 3]) return true;
        return false;
      };
      const band = Math.min(reach, w);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          const nx = t.chunk.cx + dx, ny = t.chunk.cy + dy;
          if (s.tiles.has(`${nx},${ny}`)) continue;
          if (painted(dx > 0 ? w - band : 0, dy > 0 ? h - band : 0, dx < 0 ? band : w, dy < 0 ? band : h)) {
            addTile(s, e._getChunk(nx, ny), `${nx},${ny}`);
          }
        }
      }
    }
  }

  function blurred(s, tile, radius) {
    const { width: w, height: h } = tile.source;
    const pad = Math.ceil(radius * 3);
    const big = makeCanvas(w + pad * 2, h + pad * 2), b = big.getContext('2d');
    s.tiles.forEach((o) => {
      const dx = o.chunk.cx - tile.chunk.cx, dy = o.chunk.cy - tile.chunk.cy;
      if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) b.drawImage(o.source, pad + dx * w, pad + dy * h);
    });
    const out = makeCanvas(w, h), ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.filter = `blur(${radius}px)`;
    ctx.drawImage(big, -pad, -pad);
    ctx.filter = 'none';
    return ctx.getImageData(0, 0, w, h);
  }

  function selectionMask(s, t) {
    const e = engine();
    if (!hasActivePaintMask(e)) return null;
    const { width: w, height: h } = t.source;
    const ctx = makeCanvas(w, h).getContext('2d', { willReadFrequently: true });
    ctx.fillRect(0, 0, w, h);
    const x = e.isStatic ? -e.staticWidth / 2 : t.chunk.cx * e.chunkSize;
    const y = e.isStatic ? -e.staticHeight / 2 : t.chunk.cy * e.chunkSize;
    applySelectionMaskToCtx(e, ctx, x, y, 0, 0, w, h, s.scale, 'destination-in');
    return ctx.getImageData(0, 0, w, h).data;
  }

  function filtered(s, t) {
    const src = t.data.data;
    let out;
    if (active === 'blur') {
      out = values.radius > 0 ? blurred(s, t, values.radius * s.scale)
        : new ImageData(new Uint8ClampedArray(src), t.data.width, t.data.height);
      for (let n = 0; n < (values.smooth || 0); n++) smoothEdges(out);
    }
    else {
      out = new ImageData(new Uint8ClampedArray(src), t.data.width, t.data.height);
      if (active === 'level') adjustLevel(out.data, values);
      else if (active === 'hsv') adjustHsv(out.data, values);
      else {
        const soft = blurred(s, t, values.radius * s.scale).data, d = out.data, k = values.amount / 100;
        for (let i = 0; i < d.length; i += 4) {
          if (!d[i + 3]) continue;
          for (let c = i; c < i + 3; c++) {
            const diff = src[c] - soft[c];
            if (Math.abs(diff) > values.threshold) d[c] = clamp(src[c] + diff * k);
          }
        }
      }
    }
    const d = out.data, mask = selectionMask(s, t), lock = !!engine().layerSettings[s.layer]?.alphaLock;
    if (mask || lock) {
      for (let i = 0; i < d.length; i += 4) {
        if (lock) d[i + 3] = src[i + 3];
        if (!mask) continue;
        const m = mask[i + 3] / 255;
        for (let c = i; c < i + 4; c++) d[c] = src[c] + (d[c] - src[c]) * m;
      }
    }
    return out;
  }

  function show(s, t, image) {
    t.chunk.ctxs[s.layer].putImageData(image, 0, 0);
    if (t.chunk.isEmpty) t.chunk.isEmpty[s.layer] = false;
    if (t.chunk.gpuDirty) t.chunk.gpuDirty[s.layer] = true;
    if (t.chunk.gpuDirtyRects) t.chunk.gpuDirtyRects[s.layer] = null;
    engine().gpuRenderer?.markChunkLayerDirty(t.chunk, s.layer);
  }

  function restore() {
    if (!session) return;
    session.tiles.forEach((t) => {
      show(session, t, t.data);
      if (t.chunk.isEmpty) t.chunk.isEmpty[session.layer] = t.wasEmpty;
    });
  }

  function preview() {
    clearTimeout(timer);
    timer = null;
    if (!session) return;
    restore();
    if (!isNeutral(active, values)) {
      if (active === 'blur') addNeighbours(session, values.radius * session.scale);
      session.tiles.forEach((t) => show(session, t, filtered(session, t)));
    }
    engine().gpuRenderer?.requestRender?.();
    engine().refresh?.();
  }

  function end() {
    clearTimeout(timer);
    timer = null;
    session = null;
    app._pauseAutosaveForModal = false;
  }

  function cancel() {
    if (!session) return;
    restore();
    end();
    engine().refresh?.();
    values = defaults();
    renderSliders();
  }

  function apply() {
    if (!session) return;
    if (timer) preview();
    if (isNeutral(active, values)) { cancel(); return; }
    const e = engine(), s = session, history = new Map();
    s.tiles.forEach((t) => {
      const result = t.chunk.ctxs[s.layer].getImageData(0, 0, t.source.width, t.source.height);
      show(s, t, t.data); // the undo snapshot must see the original
      history.set(t.id, captureLayerSnapshot(e, t.chunk, s.layer, { needCanvas: true, wasEmpty: t.wasEmpty }));
      show(s, t, result);
      e._markDirty(t.id, s.layer, false);
    });
    if (history.size) {
      e._pushHistory({ type: 'stroke', chunks: history, selection: null });
      e._clearStack(e.redoStack);
    }
    end();
    e.refresh?.();
    app._status?.(`${FILTERS[active].label} APPLIED`);
    if (app.autosaveEnabled) app._triggerAutoSave?.();
    values = defaults();
    renderSliders();
  }

  function renderSliders() {
    const box = drawer.querySelector('.flt-sliders');
    box.innerHTML = '';
    FILTERS[active].sliders.forEach(([key, label, min, max, , unit]) => {
      const head = document.createElement('div');
      head.className = 'flt-label';
      const val = document.createElement('span');
      head.append(label, val);
      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'brutal-range';
      input.min = min; input.max = max; input.value = values[key];
      val.textContent = `${values[key]}${unit}`;
      input.oninput = () => {
        values[key] = Number(input.value);
        val.textContent = `${values[key]}${unit}`;
        if (!session) session = begin();
        if (session && !timer) timer = setTimeout(preview, 80);
      };
      input.onchange = () => { if (session) preview(); };
      box.append(head, input);
      
      // Add protection radio buttons for HSV density slider
      if (active === 'hsv' && key === 'density') {
        const protectWrap = document.createElement('div');
        protectWrap.style.cssText = 'display:flex;gap:8px;margin-top:4px;font-size:8px;';
        const prot = getProtect();
        ['skin', 'gray'].forEach(pk => {
          const label = document.createElement('label');
          label.style.cssText = 'display:flex;align-items:center;gap:4px;cursor:pointer;';
          const inp = document.createElement('input');
          inp.type = 'radio';
          inp.name = `flt-protect-${pk}`;
          inp.value = 'on';
          inp.checked = !prot[pk]; // radio ON = protection OFF
          inp.style.cssText = 'width:12px;height:12px;accent-color:#000;';
          inp.onchange = () => {
            setProtect(pk, !inp.checked);
            setTimeout(() => renderSliders(), 0);
          };
          label.append(inp, document.createTextNode(pk === 'skin' ? 'Skin' : 'Gray'));
          protectWrap.appendChild(label);
        });
        box.appendChild(protectWrap);
      }
    });
    if (active === 'blur') {
      const smooth = document.createElement('button');
      smooth.type = 'button';
      smooth.className = 'mini-btn flt-smooth';
      const label = () => { smooth.textContent = values.smooth ? `SMOOTH ×${values.smooth}` : 'SMOOTH'; };
      smooth.title = 'Anti-alias edges; tap again for more, then APPLY';
      smooth.onclick = () => {
        values.smooth = Math.min(5, (values.smooth || 0) + 1);
        label();
        if (!session) session = begin();
        if (session) preview();
      };
      label();
      box.appendChild(smooth);
    }
  }

  function select(id) {
    cancel();
    active = id;
    values = defaults();
    drawer.querySelectorAll('.flt-tabs button').forEach((b) => b.classList.toggle('active-btn', b.dataset.id === id));
    renderSliders();
  }

  Object.entries(FILTERS).forEach(([id, f]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini-btn';
    b.dataset.id = id;
    b.textContent = f.label;
    b.onclick = () => select(id);
    drawer.querySelector('.flt-tabs').appendChild(b);
  });
  drawer.querySelector('[data-act="apply"]').onclick = apply;
  drawer.querySelector('[data-act="cancel"]').onclick = cancel;

  function toggle(open) {
    drawer.classList.toggle('hidden', !open);
    button.classList.toggle('active-btn', open);
    if (open) {
      // Both drawers share one spot; the texture mode itself stays on.
      hidTexture = !textureDrawer.classList.contains('hidden');
      textureDrawer.classList.add('hidden');
      drawer.style.width = textureDrawer.style.width;
      drawer.style.padding = textureDrawer.style.padding;
      select(active);
    } else {
      cancel();
      if (hidTexture && app.engine.textureModeEnabled) textureDrawer.classList.remove('hidden');
      hidTexture = false;
    }
  }
  button.onclick = () => toggle(drawer.classList.contains('hidden'));
  header.addEventListener('click', () => { if (!drawer.classList.contains('hidden')) { hidTexture = false; toggle(false); } }, true);
  // Anything else that touches the layer drops the preview first.
  document.addEventListener('pointerdown', (e) => {
    if (session && e.target.closest?.('#btn-undo, #btn-redo, #btn-save, #panel-layers, #btn-side-transform')) cancel();
  }, true);
  document.addEventListener('keydown', () => { if (session) cancel(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });

  return { cancel };
}
