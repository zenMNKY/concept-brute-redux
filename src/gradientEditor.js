// Photoshop-style gradient editor for MyPaint brushes, in the app's theme.
import { rgb, clamp, sorted, sample, compile, load } from './gradientData.js';
import { normalizeHex, hexToRgb } from './colorUtils.js';
import { getSliderDescriptors } from './paletteManager.js';

const solid = [[0, 1], [1, 1]];
const PRESETS = [
  ['Black to white', ['#000000', '#ffffff'], solid],
  ['Soft fade', ['#000000', '#000000'], [[0, 1], [1, 0]]],
  ['Ring', ['#000000', '#000000'], [[0, 0], [0.7, 1], [1, 0]]],
  ['Sunset', ['#f2d13a', '#e34234', '#5b2a86'], solid],
  ['Sea', ['#e8f7f2', '#1f9bb5', '#003153'], solid],
];

const CSS = `
.ge-shade{position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;padding:8px}
.ge-win{width:min(360px,100%);max-height:100%;overflow:auto;background:var(--win-bg,#333);color:var(--win-fg,#e8e8e8);border:1px solid var(--win-border,#5a5a5a);box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:10px;font-weight:700}
.ge-title{display:flex;justify-content:space-between;align-items:center;padding:6px 8px;border-bottom:1px solid var(--win-border,#5a5a5a)}
.ge-body{padding:8px}
.ge-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:8px}
.ge-win button,.ge-win select,.ge-win input{font:inherit;color:inherit;background:var(--win-bg,#333);border:1px solid var(--win-border,#5a5a5a);min-height:26px}
.ge-win input[type=number]{width:54px}
.ge-win button:disabled{opacity:.4}
.ge-win .ge-swatch{width:44px;height:26px}
.ge-track{position:relative;height:96px;margin:10px 9px 0;touch-action:none;cursor:copy}
.ge-bar{position:absolute;left:0;right:0;top:24px;height:40px;border:1px solid var(--win-border,#5a5a5a);background:repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/12px 12px}
.ge-bar div{width:100%;height:100%}
.ge-stop{position:absolute;width:16px;height:22px;margin-left:-8px;cursor:grab;filter:drop-shadow(0 0 1px var(--win-fg,#e8e8e8)) drop-shadow(0 0 1px var(--win-fg,#e8e8e8))}
.ge-stop.a{top:1px;clip-path:polygon(0 0,100% 0,100% 65%,50% 100%,0 65%)}
.ge-stop.c{top:65px;clip-path:polygon(50% 0,100% 35%,100% 100%,0 100%,0 35%)}
.ge-stop.sel{filter:drop-shadow(0 0 2px var(--accent-red, #F15B85)) drop-shadow(0 0 2px var(--accent-red, #F15B85))}
.ge-mid{position:absolute;width:8px;height:8px;margin-left:-4px;background:var(--win-fg,#e8e8e8);transform:rotate(45deg);cursor:ew-resize}
.ge-pick{width:min(220px,100%)}
.ge-pick .cs-bar-row{margin-bottom:5px}
.ge-pick .swatch-cell{width:22px;height:22px;min-height:22px}
`;

function windowShell(title, body) {
  if (!document.getElementById('ge-style')) {
    const st = document.createElement('style');
    st.id = 'ge-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const shade = document.createElement('div');
  shade.className = 'ge-shade';
  shade.innerHTML = `<div class="ge-win" role="dialog" aria-label="${title}"><div class="ge-title"><span>${title}</span></div><div class="ge-body">${body}</div></div>`;
  document.body.appendChild(shade);
  return shade;
}

// Same layout as the canvas colour window: HSV bars, brush colour, swatches.
export function pickColour(app, start, onPick, title = 'STOP COLOR') {
  const shade = windowShell(title, `<div data-bars></div><div class="ge-row" data-swatches></div>
    <div class="ge-row" style="justify-content:flex-end"><button type="button" data-cancel>CANCEL</button><button type="button" data-ok>OK</button></div>`);
  shade.querySelector('.ge-win').classList.add('ge-pick');
  const bars = shade.querySelector('[data-bars]');
  let hex = start;
  const set = (next) => { hex = normalizeHex(next, hex); onPick(hex); draw(); };
  const draw = () => {
    getSliderDescriptors('hsv', hex).forEach((d, i) => {
      let track = bars.children[i]?.firstChild;
      if (!track) {
        const row = document.createElement('div');
        row.className = 'cs-bar-row';
        row.innerHTML = '<div class="cs-bar-track"><span class="cs-bar-label"></span><span class="cs-bar-val"></span><div class="cs-bar-thumb"></div></div>';
        bars.appendChild(row);
        track = row.firstChild;
        const apply = (e) => {
          const r = track.getBoundingClientRect();
          const fresh = getSliderDescriptors('hsv', hex)[i];
          set(fresh.apply(fresh.min + clamp((e.clientX - r.left) / r.width, 0, 1) * (fresh.max - fresh.min)));
        };
        track.onpointerdown = (e) => { e.preventDefault(); track.setPointerCapture(e.pointerId); apply(e); };
        track.onpointermove = (e) => { if (track.hasPointerCapture(e.pointerId)) apply(e); };
      }
      track.style.background = d.grad;
      track.children[0].textContent = d.label.replace('HSV · ', '');
      track.children[1].textContent = d.display;
      track.children[2].style.left = `${clamp((d.value - d.min) / (d.max - d.min || 1), 0, 1) * 100}%`;
    });
  };
  const swatches = shade.querySelector('[data-swatches]');
  const add = (label, colour, click) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = label;
    if (colour) { b.className = 'swatch-cell'; b.style.background = colour; } else { b.textContent = label; b.style.width = '100%'; }
    b.onclick = click;
    swatches.appendChild(b);
  };
  add('FROM BRUSH COLOR', null, () => set(app.engine?.brush?.color || hex));
  (app.swatches?.state?.groups || []).forEach((g) => (g.colors || []).forEach((c) => add(c, c, () => set(c))));
  shade.querySelector('[data-ok]').onclick = () => shade.remove();
  shade.querySelector('[data-cancel]').onclick = () => { onPick(start); shade.remove(); };
  draw();
}

export function openGradientEditor(app, source, onChange) {
  const before = source ? JSON.parse(JSON.stringify(source)) : undefined;
  let g = load(source);
  g.on = true;
  let sel = { k: 'c', s: g.c[0] };
  let drag = null;
  let frame = 0;

  const shade = windowShell('GRADIENT EDITOR', `<div>PRESETS</div>
    <div class="ge-row" data-presets></div>
    <div class="ge-row">TYPE <select data-type><option value="1">Linear</option><option value="2">Radial</option></select>
      <button type="button" data-reverse>REVERSE</button></div>
    <div class="ge-track"><div class="ge-bar"><div></div></div></div>
    <div class="ge-row">STOP
      <button type="button" class="ge-swatch" data-colour aria-label="Stop colour"></button>
      <label data-oplabel>OPACITY % <input type="number" data-opacity min="0" max="100"></label>
      <label>LOCATION % <input type="number" data-location min="0" max="100"></label>
      <button type="button" data-delete>DELETE</button></div>
    <div class="ge-row" style="justify-content:flex-end"><button type="button" data-cancel>CANCEL</button><button type="button" data-ok>OK</button></div>`);
  const q = (s) => shade.querySelector(s);
  const track = q('.ge-track');

  const emit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => onChange(compile(g)));
  };
  const css = (g2) => { const c = compile(g2); return `linear-gradient(90deg,${c.stops.map((p, i) => `${c.colors[i]} ${p * 100}%`).join(',')})`; };

  const render = () => {
    q('.ge-bar div').style.background = css(g);
    track.querySelectorAll('.ge-stop,.ge-mid').forEach((e) => e.remove());
    for (const k of ['a', 'c']) {
      const l = sorted(g[k]);
      l.forEach((s, i) => {
        const e = document.createElement('div');
        e.className = `ge-stop ${k}` + (sel.s === s ? ' sel' : '');
        e.style.left = `${s.p * 100}%`;
        const grey = Math.round(255 * (1 - s.v));
        e.style.background = k === 'c' ? s.v : `rgb(${grey},${grey},${grey})`;
        e.stop = { k, s };
        track.appendChild(e);
        if (!l[i + 1]) return;
        const d = document.createElement('div');
        d.className = 'ge-mid';
        d.style.left = `${(s.p + (l[i + 1].p - s.p) * (s.m ?? 0.5)) * 100}%`;
        d.style.top = k === 'a' ? '11px' : '73px';
        d.mid = { a: s, b: l[i + 1] };
        track.appendChild(d);
      });
    }
    const colour = sel.k === 'c';
    q('[data-type]').value = String(g.type);
    q('[data-colour]').style.display = colour ? '' : 'none';
    q('[data-oplabel]').style.display = colour ? 'none' : '';
    if (colour) q('[data-colour]').style.background = sel.s.v;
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
        const k = ev.clientY - track.getBoundingClientRect().top < 44 ? 'a' : 'c';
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

  q('[data-colour]').onclick = () => { const s = sel.s; pickColour(app, s.v, (hex) => { s.v = hex; update(); }); };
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
      type: 1,
      c: cols.map((v, i) => ({ p: i / (cols.length - 1), v })),
      a: alpha.map(([p, v]) => ({ p, v })),
    };
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ge-swatch';
    b.title = name;
    b.setAttribute('aria-label', name);
    b.style.background = css(preset);
    b.onclick = () => {
      g = { ...JSON.parse(JSON.stringify(preset)), type: g.type, on: true };
      sel = { k: 'c', s: g.c[0] };
      update();
    };
    q('[data-presets]').appendChild(b);
  }

  const close = () => { cancelAnimationFrame(frame); shade.remove(); };
  q('[data-ok]').onclick = () => { close(); onChange(compile(g)); };
  q('[data-cancel]').onclick = () => { close(); onChange(before); };
  render();
}
