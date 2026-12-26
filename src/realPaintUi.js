// SPDX-License-Identifier: GPL-3.0-only
// PIGMENT tab beside the brush settings.
import { brushKey, settingsFor, updateSettings, availability, evalPoints, SENSORS } from './realPaint.js';

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export function installRealPaintUi(app) {
  const pane = document.getElementById('real-paint-pane');
  const tabSet = document.getElementById('tab-tip-settings');
  const tabPig = document.getElementById('tab-tip-pigment');
  const settings = document.querySelector('#tip-settings-wrap > .brush-settings-container');
  if (!pane || !tabSet || !tabPig || !settings) return { sync() {} };
  const key = () => brushKey(app);
  const set = (patch) => { updateSettings(key(), patch); sync(); };
  const items = []; // { id, row, refresh(s) }
  const add = (id, row, refresh) => { pane.appendChild(row); items.push({ id, row, refresh }); };

  const bright = el('div', 'rp-row');
  bright.appendChild(el('div', 'rp-label', 'BRIGHTNESS'));
  const seg = el('div', 'rp-seg');
  const steps = [0, 1, 2, 3, 4].map((i) => {
    const b = el('button', 'mini-btn', String(i));
    b.type = 'button';
    b.onclick = () => set({ brightness: i });
    seg.appendChild(b);
    return b;
  });
  bright.appendChild(seg);
  add('brightness', bright, (s) => steps.forEach((b, i) => b.classList.toggle('active-btn', s.brightness === i)));

  function curveEditor(field) {
    const box = el('div', 'rp-dyn');
    const head = el('div', 'rp-dyn-head');
    const on = el('button', 'mini-btn', 'PEN');
    on.type = 'button';
    on.title = 'Pen dynamics';
    const sensor = el('select', 'rp-sensor');
    SENSORS.forEach(([v, t]) => { const o = el('option', '', t); o.value = v; sensor.appendChild(o); });
    head.append(on, sensor);
    const cv = el('canvas', 'rp-curve');
    cv.width = cv.height = 160;
    box.append(head, cv);
    const get = () => settingsFor(key())[field];
    const patch = (p) => set({ [field]: { ...get(), ...p } });
    on.onclick = () => patch({ on: !get().on });
    sensor.onchange = () => patch({ sensor: sensor.value });
    const draw = (points) => {
      const c = cv.getContext('2d'), css = getComputedStyle(document.documentElement);
      const v = (n, f) => css.getPropertyValue(n).trim() || f;
      c.fillStyle = v('--win-bg', '#333'); c.fillRect(0, 0, 160, 160);
      c.strokeStyle = v('--win-border', '#5a5a5a'); c.lineWidth = 1;
      for (let i = 1; i < 4; i++) { c.strokeRect(i * 40, 0, 0.01, 160); c.strokeRect(0, i * 40, 160, 0.01); }
      c.strokeStyle = '#0071BD'; c.lineWidth = 3; c.beginPath();
      for (let i = 0; i <= 80; i++) c[i ? 'lineTo' : 'moveTo'](i * 2, 160 - evalPoints(points, i / 80) * 160);
      c.stroke();
      c.fillStyle = '#F15B85';
      points.forEach((p) => c.fillRect(p[0] * 160 - 5, 160 - p[1] * 160 - 5, 10, 10));
    };
    // Drag a point; tap elsewhere to add one; drag a middle point outside to remove it.
    let drag = null;
    const at = (e) => {
      const r = cv.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
    };
    cv.onpointerdown = (e) => {
      e.preventDefault();
      const [x, y] = at(e);
      const pts = get().points.map((p) => [...p]);
      let i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.12);
      if (i < 0) {
        i = pts.findIndex((p) => p[0] > x);
        if (i < 1) return;
        pts.splice(i, 0, [x, y]);
      }
      drag = { i, pts };
      cv.setPointerCapture(e.pointerId);
      draw(pts);
    };
    cv.onpointermove = (e) => {
      if (!drag) return;
      const [x, y] = at(e), { i, pts } = drag, last = pts.length - 1;
      drag.remove = i > 0 && i < last && (x < -0.15 || x > 1.15 || y < -0.15 || y > 1.15);
      pts[i] = [
        i === 0 || i === last ? pts[i][0] : Math.max(pts[i - 1][0] + 0.01, Math.min(pts[i + 1][0] - 0.01, x)),
        Math.max(0, Math.min(1, y))
      ];
      draw(drag.remove ? pts.filter((_, k) => k !== i) : pts);
    };
    cv.onpointerup = cv.onpointercancel = () => {
      if (!drag) return;
      const { i, pts, remove } = drag;
      drag = null;
      if (remove) pts.splice(i, 1);
      patch({ points: pts });
    };
    return {
      box,
      refresh(d) {
        on.classList.toggle('active-btn', d.on);
        sensor.value = d.sensor;
        sensor.style.display = cv.style.display = d.on ? '' : 'none';
        if (d.on) draw(d.points);
      }
    };
  }

  function slider(id, label, dynField) {
    const row = el('div', 'rp-row');
    const head = el('div', 'rp-label');
    const val = el('span');
    head.append(el('span', '', label), val);
    const input = el('input', 'minimal-range');
    input.type = 'range'; input.min = 0; input.max = 100; input.step = 1;
    input.oninput = () => { updateSettings(key(), { [id]: input.value / 100 }); val.textContent = `${input.value}%`; };
    input.onchange = () => sync();
    row.append(head, input);
    const curve = dynField ? curveEditor(dynField) : null;
    if (curve) row.appendChild(curve.box);
    add(id, row, (s) => {
      input.value = Math.round(s[id] * 100);
      val.textContent = `${input.value}%`;
      curve?.refresh(s[dynField]);
    });
  }

  function toggle(id, label) {
    const row = el('div', 'rp-row rp-toggle');
    const b = el('button', 'mini-btn');
    b.type = 'button';
    b.onclick = () => set({ [id]: !settingsFor(key())[id] });
    row.append(el('span', 'rp-label', label), b);
    add(id, row, (s) => { b.textContent = s[id] ? 'ON' : 'OFF'; b.classList.toggle('active-btn', s[id]); });
  }

  slider('wetness', 'WETNESS', 'dynWetness');
  slider('richness', 'RICHNESS', 'dynRichness');
  slider('dirtiness', 'DIRTY BRUSH', 'dynDirtiness');
  toggle('cleanReload', 'CLEAN RELOAD');
  toggle('depositLoaded', 'DEPOSIT LOADED');
  slider('colourRate', 'COLOUR RATE');

  function sync() {
    if (pane.classList.contains('hidden')) return;
    const s = settingsFor(key()), ok = availability(app);
    items.forEach(({ id, row, refresh }) => {
      refresh(s);
      row.classList.toggle('rp-off', !ok[id]);
      row.querySelectorAll('input,button,select').forEach((n) => { n.disabled = !ok[id]; });
    });
  }

  const show = (pigment) => {
    pane.classList.toggle('hidden', !pigment);
    // The settings keep their space, so this tab is exactly their size.
    settings.style.visibility = pigment ? 'hidden' : '';
    tabPig.classList.toggle('active-btn', pigment);
    tabSet.classList.toggle('active-btn', !pigment);
    sync();
  };
  tabSet.onclick = () => show(false);
  tabPig.onclick = () => show(true);
  // Tool, brush and colour-mode changes all come from a tap or a key.
  const later = (e) => { if (!pane.contains(e.target)) setTimeout(sync, 60); };
  document.addEventListener('click', later, true);
  document.addEventListener('keyup', later, true);
  return { sync };
}
