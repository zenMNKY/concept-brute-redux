// Gradient editor laid out like Photoshop's, styled like the layer adjustments
// window. Stop colours are picked in a copy of the canvas colour window.
import { clamp, sorted, sample, compile, load } from './gradientData.js';
import { BgSwatchesUi } from './bgSwatchesUi.js';

const copy = (v) => JSON.parse(JSON.stringify(v));

// The canvas colour window, pointed at a colour of our own.
class ColourWindow extends BgSwatchesUi {
  constructor(app, start, onPick) {
    super(app, { panel: 'panel-pick', sliders: 'pick-hsv-sliders', groups: 'pick-swatches-groups' });
    this.hex = start;
    this.onPick = onPick;
  }
  _currentHex() { return this.hex || '#000000'; }
  _applyColor(hex) { this.hex = hex; this.onPick(hex); }
}

export function pickColour(app, start, onPick, title = 'STOP COLOR') {
  document.getElementById('panel-pick')?.remove();
  const panel = document.getElementById('panel-bg-swatches').cloneNode(true);
  panel.id = 'panel-pick';
  panel.querySelector('.panel-handle').removeAttribute('id');
  panel.querySelector('.panel-title').textContent = title;
  panel.querySelector('#bg-hsv-sliders').id = 'pick-hsv-sliders';
  panel.querySelector('#bg-swatches-groups').id = 'pick-swatches-groups';
  panel.classList.remove('hidden');
  panel.style.setProperty('z-index', '20001', 'important');
  document.body.appendChild(panel);
  new ColourWindow(app, start, onPick).init();
  panel.querySelector('.panel-close-btn').onclick = () => panel.remove();
}

const KEY = 'brute_gradient_presets_v1';
const make = (colours, alpha = [[0, 1], [1, 1]]) => ({
  c: colours.map((v, i) => ({ p: i / (colours.length - 1), v })),
  a: alpha.map(([p, v]) => ({ p, v })),
  smooth: 100,
});
function loadPresets() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (Array.isArray(saved)) return saved;
  } catch (_) {}
  return [make(['#000000', '#ffffff']), make(['#000000', '#000000'], [[0, 1], [1, 0]]),
    make(['#000000', '#000000'], [[0, 0], [0.7, 1], [1, 0]]), make(['#f2d13a', '#e34234', '#5b2a86']), make(['#e8f7f2', '#1f9bb5', '#003153'])];
}
const preview = (g) => {
  const c = compile(g);
  return `linear-gradient(90deg,${c.stops.map((p, i) => `${c.colors[i]} ${p * 100}%`).join(',')}),repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/10px 10px`;
};
const look = (g) => JSON.stringify([sorted(g.c), sorted(g.a), g.smooth ?? 100]);

const CSS = `
.ge-shade{position:fixed;inset:0;z-index:20000;display:flex;align-items:center;justify-content:center;padding:6px}
.ge-win{width:344px;max-width:100%;max-height:100%;overflow:auto;background:#161616;color:#fff;border:2px solid #000;box-shadow:10px 10px 0 0 #000;font-size:9px;font-weight:900}
.ge-title{display:flex;justify-content:space-between;align-items:center;padding:5px 8px;background:#000;letter-spacing:.7px;font-size:10px}
.ge-body{display:flex;flex-direction:column;gap:7px;padding:9px}
.ge-row{display:flex;gap:5px;align-items:center}
.ge-win button,.ge-win input[type=number]{font:inherit;color:#fff;background:#262626;border:2px solid #000;min-height:27px;box-sizing:border-box}
.ge-win input[type=number]{width:46px;background:#0d0d0d}
.ge-win button:disabled,.ge-off{opacity:.35;pointer-events:none}
.ge-type{width:30px;padding:3px}
.ge-type i{display:block;height:17px;border:1px solid #888}
.ge-type.on{border-color:var(--accent-red,#F15B85)}
.ge-win .ge-drop{flex:1;min-width:0;display:flex;gap:4px;align-items:center;padding:3px}
.ge-drop i{flex:1;height:17px}
.ge-menu{display:none;grid-template-columns:repeat(4,1fr);gap:4px;max-height:96px;overflow:auto;background:#0d0d0d;padding:4px;border:2px solid #000}
.ge-menu button{height:28px}
.ge-track{position:relative;height:66px;margin:0 8px;touch-action:none;cursor:copy}
.ge-bar{position:absolute;left:0;right:0;top:20px;height:26px;background:repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/10px 10px}
.ge-bar div{width:100%;height:100%}
.ge-stop{position:absolute;width:13px;height:18px;margin-left:-6.5px;background:#eee;cursor:grab}
.ge-stop b{position:absolute;left:2px;right:2px;height:9px;border:1px solid #000}
.ge-stop.a{top:1px;clip-path:polygon(0 0,100% 0,100% 65%,50% 100%,0 65%)}
.ge-stop.a b{top:1px}
.ge-stop.c{top:47px;clip-path:polygon(50% 0,100% 35%,100% 100%,0 100%,0 35%)}
.ge-stop.c b{bottom:1px}
.ge-stop.sel{background:var(--accent-red,#F15B85)}
.ge-mid{position:absolute;width:6px;height:6px;margin-left:-4px;border:1px solid #fff;background:#161616;transform:rotate(45deg);cursor:ew-resize}
.ge-win fieldset{border:1px solid #555;margin:0;padding:6px;display:flex;flex-direction:column;gap:6px}
.ge-win fieldset .ge-row{justify-content:space-between}
.ge-swatch{width:46px}
`;

export function openGradientEditor(app, source, onChange) {
  if (!document.getElementById('ge-style')) {
    const st = document.createElement('style');
    st.id = 'ge-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const before = source ? copy(source) : undefined;
  const opened = load(source);
  opened.on = true;
  opened.smooth ??= 100;
  let g = copy(opened);
  let sel = { k: 'c', s: g.c[0] };
  let presets = loadPresets();
  let index = presets.findIndex((p) => look(p) === look(g));
  let drag = null;
  let frame = 0;

  const shade = document.createElement('div');
  shade.className = 'ge-shade';
  shade.innerHTML = `<div class="ge-win" role="dialog" aria-label="Gradient editor">
  <div class="ge-title"><span>GRADIENT EDITOR</span><button type="button" data-cancel aria-label="Close">X</button></div>
  <div class="ge-body">
    <div class="ge-row">
      <button type="button" class="ge-type" data-type="1" title="Linear"><i style="background:linear-gradient(90deg,#fff,#000)"></i></button>
      <button type="button" class="ge-type" data-type="2" title="Radial"><i style="background:radial-gradient(#fff,#000)"></i></button>
      <button type="button" class="ge-drop" data-drop aria-label="Gradient presets"><i></i>▾</button>
      <button type="button" data-save>SAVE</button><button type="button" data-remove>DELETE</button>
    </div>
    <div class="ge-menu"></div>
    <div class="ge-row">Smoothness: <input type="number" data-smooth min="0" max="100"> %</div>
    <div class="ge-track"><div class="ge-bar"><div></div></div></div>
    <fieldset><legend>Stops</legend>
      <div class="ge-row" data-row="a">Opacity: <input type="number" data-opacity min="0" max="100"> % Location: <input type="number" data-location="a" min="0" max="100"> % <button type="button" data-delete="a">Delete</button></div>
      <div class="ge-row" data-row="c">Color: <button type="button" class="ge-swatch" data-colour aria-label="Stop colour"></button> Location: <input type="number" data-location="c" min="0" max="100"> % <button type="button" data-delete="c">Delete</button></div>
    </fieldset>
    <div class="ge-row" style="border-top:2px solid #000;padding-top:7px">
      <button type="button" data-reset>RESET</button>
      <label class="ge-row"><input type="checkbox" data-reverse> REVERSE</label>
      <span style="flex:1"></span>
      <button type="button" data-cancel>CANCEL</button><button type="button" data-ok style="min-width:54px">OK</button>
    </div>
  </div></div>`;
  document.body.appendChild(shade);
  const q = (s) => shade.querySelector(s);
  const track = q('.ge-track');
  const menu = q('.ge-menu');

  const emit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => onChange(compile(g)));
  };
  const render = () => {
    q('.ge-bar div').style.background = preview(g);
    q('[data-drop] i').style.background = preview(g);
    track.querySelectorAll('.ge-stop,.ge-mid').forEach((e) => e.remove());
    for (const k of ['a', 'c']) {
      const l = sorted(g[k]);
      l.forEach((s, i) => {
        const e = document.createElement('div');
        e.className = `ge-stop ${k}` + (sel.s === s ? ' sel' : '');
        e.style.left = `${s.p * 100}%`;
        const grey = Math.round(255 * (1 - s.v));
        e.innerHTML = `<b style="background:${k === 'c' ? s.v : `rgb(${grey},${grey},${grey})`};pointer-events:none"></b>`;
        e.stop = { k, s };
        track.appendChild(e);
        const next = l[i + 1];
        // Midpoints show beside the selected stop, as in Photoshop.
        if (!next || (sel.s !== s && sel.s !== next)) return;
        const d = document.createElement('div');
        d.className = 'ge-mid';
        d.style.left = `${(s.p + (next.p - s.p) * (s.m ?? 0.5)) * 100}%`;
        d.style.top = k === 'a' ? '11px' : '49px';
        d.mid = { a: s, b: next };
        track.appendChild(d);
      });
      const active = sel.k === k;
      q(`[data-row="${k}"]`).classList.toggle('ge-off', !active);
      q(`[data-location="${k}"]`).value = active ? Math.round(sel.s.p * 100) : '';
      q(`[data-delete="${k}"]`).disabled = !active || g[k].length <= 2;
    }
    q('[data-opacity]').value = sel.k === 'a' ? Math.round(sel.s.v * 100) : '';
    q('[data-colour]').style.background = sel.k === 'c' ? sel.s.v : '#262626';
    q('[data-smooth]').value = g.smooth;
    q('[data-reverse]').checked = !!g.rev;
    q('[data-remove]').disabled = !presets.length;
    shade.querySelectorAll('[data-type]').forEach((b) => b.classList.toggle('on', Number(b.dataset.type) === g.type));
  };
  const update = () => { render(); emit(); };
  const use = (p) => {
    g = { ...copy(p), type: g.type, on: true };
    g.smooth ??= 100;
    sel = { k: 'c', s: g.c[0] };
    update();
  };
  const storePresets = () => {
    try { localStorage.setItem(KEY, JSON.stringify(presets)); } catch (_) {}
    menu.textContent = '';
    presets.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', `Preset ${i + 1}`);
      b.style.background = preview(p);
      b.onclick = () => { index = i; menu.style.display = 'none'; use(p); };
      menu.appendChild(b);
    });
  };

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
        const k = ev.clientY - track.getBoundingClientRect().top < 33 ? 'a' : 'c';
        const p = posOf(ev);
        const s = { p, v: sample(g[k], p, g.smooth / 100) };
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

  const percent = (el) => clamp(Number(el.value) / 100 || 0, 0, 1);
  q('[data-opacity]').onchange = (e) => { sel.s.v = percent(e.target); update(); };
  q('[data-smooth]').onchange = (e) => { g.smooth = Math.round(percent(e.target) * 100); update(); };
  shade.querySelectorAll('[data-location]').forEach((el) => { el.onchange = () => { sel.s.p = percent(el); update(); }; });
  shade.querySelectorAll('[data-delete]').forEach((b) => {
    b.onclick = () => {
      g[sel.k].splice(g[sel.k].indexOf(sel.s), 1);
      sel = { k: sel.k, s: g[sel.k][0] };
      update();
    };
  });
  shade.querySelectorAll('[data-type]').forEach((b) => { b.onclick = () => { g.type = Number(b.dataset.type); update(); }; });
  q('[data-colour]').onclick = () => { const s = sel.s; pickColour(app, s.v, (hex) => { s.v = hex; update(); }); };
  q('[data-drop]').onclick = () => { menu.style.display = menu.style.display === 'grid' ? 'none' : 'grid'; };
  q('[data-save]').onclick = () => {
    if (presets.some((p) => look(p) === look(g))) return;
    presets.push({ c: copy(g.c), a: copy(g.a), smooth: g.smooth });
    index = presets.length - 1;
    storePresets();
    render();
  };
  q('[data-remove]').onclick = () => {
    const at = index >= 0 ? index : 0;
    presets.splice(at, 1);
    index = presets.length ? at % presets.length : -1;
    storePresets();
    if (index >= 0) use(presets[index]); else render();
  };
  q('[data-reverse]').onchange = (e) => {
    for (const k of ['c', 'a']) {
      const l = sorted(g[k]);
      const mids = l.map((s) => s.m ?? 0.5);
      l.reverse().forEach((s, i) => { s.p = 1 - s.p; s.m = 1 - (mids[l.length - 2 - i] ?? 0.5); });
    }
    g.rev = e.target.checked;
    update();
  };
  q('[data-reset]').onclick = () => { g = copy(opened); sel = { k: 'c', s: g.c[0] }; update(); };

  const close = () => { cancelAnimationFrame(frame); document.getElementById('panel-pick')?.remove(); shade.remove(); };
  q('[data-ok]').onclick = () => { close(); onChange(compile(g)); };
  shade.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = () => { close(); onChange(before); }; });
  storePresets();
  render();
}
