// Photoshop-style gradient editor for MyPaint brush tips. Opacity stops sit
// above the bar, colour stops below, diamonds set the midpoint between two stops.
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sorted = (l) => [...l].sort((a, b) => a.p - b.p);
const mixValue = (a, b, t) => (typeof a === 'number' ? a + (b - a) * t : hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t)));

// Value at position x; each stop's m is where the half-way mix to the next one falls.
function sample(list, x) {
  const l = sorted(list);
  if (x <= l[0].p) return l[0].v;
  for (let i = 0; i < l.length - 1; i++) {
    const a = l[i], b = l[i + 1];
    if (x > b.p) continue;
    const t = (x - a.p) / Math.max(1e-6, b.p - a.p);
    const m = a.m ?? 0.5;
    return mixValue(a.v, b.v, t < m ? (0.5 * t) / m : 0.5 + (0.5 * (t - m)) / (1 - m));
  }
  return l[l.length - 1].v;
}

// Adds the flat colors/stops lists the brush stamp draws from.
function compile(g) {
  const at = new Set();
  for (const list of [g.c, g.a]) {
    const l = sorted(list);
    l.forEach((s, i) => {
      at.add(s.p);
      if (l[i + 1]) at.add(s.p + (l[i + 1].p - s.p) * (s.m ?? 0.5));
    });
  }
  const stops = [...at].sort((a, b) => a - b);
  const colors = stops.map((p) => `rgba(${rgb(sample(g.c, p)).join(',')},${sample(g.a, p).toFixed(3)})`);
  return { ...g, stops, colors };
}

function load(src) {
  if (src && src.c && src.a) return JSON.parse(JSON.stringify(src));
  const cols = src?.colors?.length >= 2 ? src.colors : ['#000000', '#ffffff'];
  return {
    type: src?.type || 2,
    c: cols.map((v, i) => ({ p: src?.stops?.[i] ?? i / (cols.length - 1), v: String(v).startsWith('#') ? v : '#000000' })),
    a: [{ p: 0, v: 1 }, { p: 1, v: 1 }],
  };
}

const solid = [[0, 1], [1, 1]];
const PRESETS = [
  ['Black to white', ['#000000', '#ffffff'], solid],
  ['Soft fade', ['#000000', '#000000'], [[0, 1], [1, 0]]],
  ['Ring', ['#000000', '#000000'], [[0, 0], [0.7, 1], [1, 0]]],
  ['Sunset', ['#f2d13a', '#e34234', '#5b2a86'], solid],
  ['Sea', ['#e8f7f2', '#1f9bb5', '#003153'], solid],
];

const CSS = `
.ge-shade{position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:8px}
.ge-win{width:min(360px,100%);max-height:100%;overflow:auto;background:#fff;color:#000;border:3px solid #000;box-shadow:5px 5px 0 #000;padding:10px;font-size:10px;font-weight:900}
.ge-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:8px}
.ge-row button,.ge-row select,.ge-row input{font:inherit;color:#000;background:#fff;border:2px solid #000;min-height:28px}
.ge-row input[type=number]{width:56px}
.ge-preset{width:52px;height:28px}
.ge-track{position:relative;height:104px;margin:10px 9px 0;touch-action:none;cursor:copy}
.ge-bar{position:absolute;left:0;right:0;top:28px;height:44px;border:2px solid #000;background:repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/12px 12px}
.ge-bar div{width:100%;height:100%}
.ge-stop{position:absolute;width:18px;height:22px;margin-left:-9px;border:2px solid #000;cursor:grab;box-sizing:border-box}
.ge-stop.sel{outline:3px solid #F15B85}
.ge-mid{position:absolute;width:9px;height:9px;margin-left:-5px;background:#000;transform:rotate(45deg);cursor:ew-resize}
`;

export function openGradientEditor(source, onChange) {
  if (!document.getElementById('ge-style')) {
    const st = document.createElement('style');
    st.id = 'ge-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const before = source ? JSON.parse(JSON.stringify(source)) : undefined;
  let g = load(source);
  let sel = { k: 'c', s: g.c[0] };
  let drag = null;
  let frame = 0;
  let changed = false;

  const shade = document.createElement('div');
  shade.className = 'ge-shade';
  shade.innerHTML = `<div class="ge-win" role="dialog" aria-label="Gradient editor">
    <div>GRADIENT EDITOR</div>
    <div class="ge-row" data-presets></div>
    <div class="ge-row">TYPE <select data-type><option value="0">Off</option><option value="1">Linear</option><option value="2">Radial</option></select>
      <button type="button" data-reverse>REVERSE</button></div>
    <div class="ge-track"><div class="ge-bar"><div></div></div></div>
    <div class="ge-row"><input type="color" data-colour aria-label="Stop colour">
      <label data-oplabel>OPACITY % <input type="number" data-opacity min="0" max="100"></label>
      <label>LOCATION % <input type="number" data-location min="0" max="100"></label>
      <button type="button" data-delete>DELETE STOP</button></div>
    <div class="ge-row" style="justify-content:flex-end"><button type="button" data-cancel>CANCEL</button><button type="button" data-ok>OK</button></div>
  </div>`;
  document.body.appendChild(shade);
  const q = (s) => shade.querySelector(s);
  const track = q('.ge-track');

  const emit = () => {
    changed = true;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => onChange(compile(g)));
  };
  const css = (list, colour) => `linear-gradient(90deg,${list.stops.map((p, i) => `${colour(list.colors[i])} ${p * 100}%`).join(',')})`;

  const render = () => {
    q('.ge-bar div').style.background = css(compile(g), (c) => c);
    track.querySelectorAll('.ge-stop,.ge-mid').forEach((e) => e.remove());
    for (const k of ['a', 'c']) {
      const l = sorted(g[k]);
      l.forEach((s, i) => {
        const e = document.createElement('div');
        e.className = 'ge-stop' + (sel.s === s ? ' sel' : '');
        e.style.left = `${s.p * 100}%`;
        e.style.top = k === 'a' ? '4px' : '74px';
        const grey = Math.round(255 * (1 - s.v));
        e.style.background = k === 'c' ? s.v : `rgb(${grey},${grey},${grey})`;
        e.stop = { k, s };
        track.appendChild(e);
        if (!l[i + 1]) return;
        const d = document.createElement('div');
        d.className = 'ge-mid';
        d.style.left = `${(s.p + (l[i + 1].p - s.p) * (s.m ?? 0.5)) * 100}%`;
        d.style.top = k === 'a' ? '14px' : '82px';
        d.mid = { a: s, b: l[i + 1] };
        track.appendChild(d);
      });
    }
    const colour = sel.k === 'c';
    q('[data-type]').value = String(g.type);
    q('[data-colour]').style.display = colour ? '' : 'none';
    q('[data-oplabel]').style.display = colour ? 'none' : '';
    if (colour) q('[data-colour]').value = sel.s.v;
    else q('[data-opacity]').value = Math.round(sel.s.v * 100);
    q('[data-location]').value = Math.round(sel.s.p * 100);
    q('[data-delete]').disabled = g[sel.k].length <= 2;
  };
  const update = () => { render(); emit(); };
  const posOf = (ev) => {
    const r = track.getBoundingClientRect();
    return clamp((ev.clientX - r.left) / r.width, 0, 1);
  };

  track.onpointerdown = (ev) => {
    ev.preventDefault();
    const t = ev.target;
    if (t.mid) drag = { mid: t.mid };
    else {
      if (t.stop) sel = t.stop;
      else {
        const k = ev.clientY - track.getBoundingClientRect().top < 50 ? 'a' : 'c';
        const p = posOf(ev);
        const s = { p, v: sample(g[k], p) };
        g[k].push(s);
        sel = { k, s };
        emit();
      }
      drag = { stop: sel, y: ev.clientY, removed: false };
    }
    track.setPointerCapture(ev.pointerId);
    render();
  };
  track.onpointermove = (ev) => {
    if (!drag) return;
    const p = posOf(ev);
    if (drag.mid) {
      const { a, b } = drag.mid;
      a.m = clamp((p - a.p) / Math.max(1e-6, b.p - a.p), 0.05, 0.95);
    } else {
      // Dragging a stop well away from the bar removes it; dragging back restores it.
      const { k, s } = drag.stop;
      const away = Math.abs(ev.clientY - drag.y) > 45;
      if (away && !drag.removed && g[k].length > 2) {
        g[k].splice(g[k].indexOf(s), 1);
        drag.removed = true;
      } else if (!away && drag.removed) {
        g[k].push(s);
        drag.removed = false;
      }
      s.p = p;
    }
    update();
  };
  track.onpointerup = track.onpointercancel = () => {
    if (drag?.removed) sel = { k: drag.stop.k, s: g[drag.stop.k][0] };
    drag = null;
    render();
  };

  q('[data-colour]').oninput = (e) => { sel.s.v = e.target.value; update(); };
  q('[data-opacity]').onchange = (e) => { sel.s.v = clamp(Number(e.target.value) / 100 || 0, 0, 1); update(); };
  q('[data-location]').onchange = (e) => { sel.s.p = clamp(Number(e.target.value) / 100 || 0, 0, 1); update(); };
  q('[data-type]').onchange = (e) => { g.type = Number(e.target.value); update(); };
  q('[data-delete]').onclick = () => {
    g[sel.k].splice(g[sel.k].indexOf(sel.s), 1);
    sel = { k: sel.k, s: g[sel.k][0] };
    update();
  };
  q('[data-reverse]').onclick = () => {
    for (const k of ['c', 'a']) {
      const l = sorted(g[k]);
      const mids = l.map((s) => s.m ?? 0.5);
      l.reverse().forEach((s, i) => { s.p = 1 - s.p; s.m = 1 - (mids[l.length - 2 - i] ?? 0.5); });
    }
    update();
  };
  for (const [name, cols, alpha] of PRESETS) {
    const preset = {
      type: 2,
      c: cols.map((v, i) => ({ p: i / (cols.length - 1), v })),
      a: alpha.map(([p, v]) => ({ p, v })),
    };
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ge-preset';
    b.title = name;
    b.setAttribute('aria-label', name);
    b.style.background = css(compile(preset), (c) => c);
    b.onclick = () => {
      g = { ...JSON.parse(JSON.stringify(preset)), type: g.type || 2 };
      sel = { k: 'c', s: g.c[0] };
      update();
    };
    q('[data-presets]').appendChild(b);
  }

  const close = () => { cancelAnimationFrame(frame); shade.remove(); };
  q('[data-ok]').onclick = () => { close(); if (changed || !before?.type) onChange(compile(g)); };
  q('[data-cancel]').onclick = () => { close(); if (changed) onChange(before); };
  render();
}
