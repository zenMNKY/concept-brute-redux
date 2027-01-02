import { OPTIONS, SENSORS, curveAt } from './kritaOptions.js';
import { decodeImage } from './kritaStore.js';
// Settings window for imported Krita brushes.
const RANGES = [['spacing', 'SPACING', 0.02, 2], ['opacity', 'OPACITY', 0, 1], ['flow', 'FLOW', 0, 1], ['angle', 'ANGLE', -180, 180],
  ['ratio', 'RATIO', 0.05, 1], ['hardness', 'HARDNESS', 0, 1, 'noTip'], ['strength', 'IMPASTO STRENGTH', 0, 1, 'light'],
  ['contrast', 'CONTRAST', -1, 1, 'light'], ['brightness', 'BRIGHTNESS', -1, 1, 'light'], ['neutral', 'NEUTRAL POINT', 0, 1, 'light'],
  ['smudge', 'SMUDGE LENGTH', 0, 1, 'smudge'], ['colorRate', 'COLOR RATE', 0, 1, 'smudge'], ['density', 'DENSITY', 0, 1, 'sketch'], ['line', 'LINE WIDTH', 0.5, 10, 'sketch']];

export function openKritaSettings(brush, onChange) {
  const k = brush.krita;
  const shade = document.createElement('div');
  shade.style.cssText = 'position:fixed;inset:0;z-index:20000;display:flex;align-items:center;justify-content:center;padding:6px';
  const win = document.createElement('div');
  win.style.cssText = 'width:320px;max-width:100%;max-height:100%;overflow:auto;background:#161616;color:#fff;border:2px solid #000;box-shadow:10px 10px 0 #000;padding:9px;font-size:9px;font-weight:900';
  shade.appendChild(win);
  const add = (html) => { const d = document.createElement('div'); d.style.margin = '5px 0'; d.innerHTML = html; win.appendChild(d); return d; };
  add(`<span data-title></span>`).firstChild.textContent = `KRITA ${k.engine.toUpperCase()} · ${brush.name}`;
  const draw = () => {
    const show = { noTip: !k.tip, light: !!k.tip && k.mode === 'lightness', smudge: k.engine === 'smudge', sketch: k.engine === 'sketch' };
    win.querySelectorAll('[data-if]').forEach((e) => { e.style.display = show[e.dataset.if] ? '' : 'none'; });
  };
  if (k.tip) {
    const mode = add('TIP MODE <select><option value="mask">Alpha mask</option><option value="image">Color image</option><option value="lightness">Lightness map</option></select>').lastChild;
    mode.value = k.mode;
    mode.onchange = () => { k.mode = mode.value; draw(); onChange(); };
  }
  RANGES.forEach(([key, label, min, max, only]) => {
    const row = add(`<div style="display:flex;justify-content:space-between"><span>${label}</span><span></span></div><input type="range" class="brutal-range" style="width:100%" min="${min}" max="${max}" step="0.01" aria-label="${label}">`);
    if (only) row.dataset.if = only;
    const out = row.firstChild.lastChild, input = row.lastChild;
    input.value = k[key];
    out.textContent = Number(k[key]).toFixed(2);
    input.oninput = () => { k[key] = Number(input.value); out.textContent = k[key].toFixed(2); onChange(); };
  });
  const section = (title) => {
    const d = add('<details style="border:1px solid #555;padding:4px"><summary></summary></details>').firstChild;
    d.firstChild.textContent = title;
    return d;
  };
  const put = (parent, html) => { const e = document.createElement('div'); e.style.margin = '4px 0'; e.innerHTML = html; parent.appendChild(e); return e; };
  // Tap to add a point, drag to move it, drag it off the graph to delete it.
  const graph = (parent, sensor) => {
    const c = put(parent, '<canvas width="240" height="150" style="width:100%;background:#0d0d0d;touch-action:none"></canvas>').firstChild;
    const g = c.getContext('2d');
    const draw = () => {
      g.clearRect(0, 0, 240, 150);
      g.strokeStyle = '#ddd';
      g.beginPath();
      for (let x = 0; x <= 240; x += 4) g[x ? 'lineTo' : 'moveTo'](x, 150 - curveAt(sensor.curve, x / 240) * 150);
      g.stroke();
      g.fillStyle = '#F15B85';
      sensor.curve.forEach(([x, y]) => g.fillRect(x * 240 - 3, 150 - y * 150 - 3, 6, 6));
    };
    const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]; };
    let held = null;
    const move = (e) => {
      const [x, y] = at(e);
      const pts = sensor.curve.filter((p) => p !== held);
      held = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
      if (!(x < -0.15 || x > 1.15 || y < -0.15 || y > 1.15) || pts.length < 2) pts.push(held);
      sensor.curve = pts.sort((a, b) => a[0] - b[0]);
      draw();
      onChange();
    };
    c.onpointerdown = (e) => {
      const [x, y] = at(e);
      held = sensor.curve.find((p) => Math.hypot(p[0] - x, p[1] - y) < 0.08) || null;
      c.setPointerCapture(e.pointerId);
      move(e);
    };
    c.onpointermove = (e) => { if (c.hasPointerCapture(e.pointerId)) move(e); };
    draw();
  };
  const NAMES = { h: 'HUE', s: 'SATURATION', v: 'VALUE' };
  k.options ||= {};
  OPTIONS.forEach((key) => {
    const o = (k.options[key] ||= { on: false, value: 1, useCurve: true, sensors: [] });
    const box = section(`${NAMES[key] || key.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase()}${o.on ? ' ●' : ''}`);
    const head = put(box, `<label><input type="checkbox"> ENABLED</label><input type="range" class="brutal-range" min="0" max="${key === 'Scatter' ? 5 : 1}" step="0.01" style="width:100%" aria-label="strength">`);
    const [check, range] = head.querySelectorAll('input');
    check.checked = o.on;
    range.value = o.value;
    check.onchange = () => { o.on = check.checked; onChange(); };
    range.oninput = () => { o.value = Number(range.value); onChange(); };
    const pick = put(box, '<select><option value="">+ ADD SENSOR</option></select>').firstChild;
    SENSORS.forEach((id) => pick.add(new Option(id, id)));
    const list = put(box, '');
    const listSensors = () => {
      list.textContent = '';
      o.sensors.forEach((s, i) => {
        const row = put(list, '<span></span> <button type="button">REMOVE</button>');
        row.firstChild.textContent = s.id.toUpperCase();
        row.lastChild.onclick = () => { o.sensors.splice(i, 1); listSensors(); onChange(); };
        graph(list, s);
      });
    };
    pick.onchange = () => {
      if (pick.value && !o.sensors.some((s) => s.id === pick.value)) o.sensors.push({ id: pick.value, curve: [[0, 0], [1, 1]] });
      pick.value = '';
      o.useCurve = true;
      listSensors();
      onChange();
    };
    box.addEventListener('toggle', () => { if (box.open) listSensors(); }, { once: true });
  });
  const texture = section('TEXTURE');
  const t = k.texture;
  const file = put(texture, `${t ? 'CHANGE' : 'ADD'} TEXTURE <input type="file" accept=".png,.jpg,.pat">`).querySelector('input');
  file.onchange = async () => {
    const f = file.files[0];
    const image = f && await decodeImage(f.name, new Uint8Array(await f.arrayBuffer()));
    if (!image) return;
    k.texture = { scale: 1, mode: 'multiply', ...k.texture, image, on: true };
    onChange();
    shade.remove();
    openKritaSettings(brush, onChange);
  };
  if (t) put(texture, '<div></div>').firstChild.textContent = `${t.image.w}×${t.image.h} · ${t.mode} · scale ${Number(t.scale).toFixed(2)}`;
  put(section('DUAL BRUSH (READ ONLY)'), '<div></div>').firstChild.textContent = k.dual ? `${k.dual.op} · size ×${k.dual.size} · ${k.dual.tip ? 'image tip' : 'round tip'}` : 'None';
  put(section('ALL PRESET VALUES (READ ONLY)'), '<pre style="white-space:pre-wrap;user-select:text"></pre>').firstChild.textContent = Object.entries(k.raw || {}).map(([n, v]) => `${n}: ${v}`).join('\n');
  const close = add('<button type="button" class="brutal-btn" style="width:100%">CLOSE</button>').firstChild;
  close.onclick = () => shade.remove();
  document.body.appendChild(shade);
  draw();
}
