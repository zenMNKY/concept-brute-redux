// Brightness and Density presets for Physical mixing.
// Brightness is Reverie Paint's Real Paint preset. Density is subtractive
// saturation (as in film / DaVinci Resolve): colour gets deeper and darker
// while greys stay as they are. Both act only on mixed pixels.
const BRIGHTNESS = [0, 0.05, 0.10, 0.18, 0.25];
const DENSITY = [0, 0.15, 0.30, 0.45, 0.60];
const KEY = 'brute_mix_tune_v1';
let level = { brightness: 1, density: 1 };
try { level = { ...level, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) {}

const bright = () => BRIGHTNESS[level.brightness - 1] || 0;
const dense = () => DENSITY[level.density - 1] || 0;
export const mixTuned = () => bright() > 0 || dense() > 0;
export const getMixLevel = (k) => level[k];
export function setMixLevel(k, n) {
  level[k] = n;
  try { localStorage.setItem(KEY, JSON.stringify(level)); } catch (_) {}
}

const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const srgb = (v) => (v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * Math.pow(Math.min(1, v), 1 / 2.4) - 0.055);
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// rgb (sRGB 0..1, changed in place) is the mix of a and b at t.
export function tuneMix(rgb, a, b, t) {
  const k = bright(), d = dense();
  if (k > 0) {
    let r = lin(rgb[0]), g = lin(rgb[1]), bl = lin(rgb[2]);
    const target = (1 - t) * luma(lin(a[0]), lin(a[1]), lin(a[2])) + t * luma(lin(b[0]), lin(b[1]), lin(b[2]));
    const current = luma(r, g, bl);
    if (current > 1e-6) {
      const gain = Math.min(2, Math.max(1, (current + k * (target - current)) / current));
      r *= gain; g *= gain; bl *= gain;
      const grey = luma(r, g, bl);
      r += (grey - r) * 0.1 * k; g += (grey - g) * 0.1 * k; bl += (grey - bl) * 0.1 * k;
      rgb[0] = srgb(r); rgb[1] = srgb(g); rgb[2] = srgb(bl);
    }
  }
  if (d > 0) densify(rgb, d * 4 * t * (1 - t));
  return rgb;
}

// Subtractive saturation: keep the strongest channel, pull the others away from it.
export function densify(rgb, amount) {
  const m = Math.max(rgb[0], rgb[1], rgb[2]);
  if (m <= 0 || amount === 0) return rgb;
  for (let c = 0; c < 3; c++) rgb[c] = m * Math.pow(Math.max(0, rgb[c]) / m, 1 + amount);
  return rgb;
}

export const GLSL_MIX_TUNE = `
uniform float u_mixBright, u_mixDensity;
vec3 mtLin(vec3 c){c=clamp(c,0.,1.);return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}
vec3 mtSrgb(vec3 c){c=clamp(c,0.,1.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));}
vec3 mixTune(vec3 o, vec3 a, vec3 b, float t){
  const vec3 W=vec3(.2126,.7152,.0722);
  if(u_mixBright>0.){
    vec3 l=mtLin(o);float target=mix(dot(mtLin(a),W),dot(mtLin(b),W),t),cur=dot(l,W);
    if(cur>1e-6){l*=clamp((cur+u_mixBright*(target-cur))/cur,1.,2.);l+=(vec3(dot(l,W))-l)*.1*u_mixBright;o=mtSrgb(l);}
  }
  float w=u_mixDensity*4.*t*(1.-t);float m=max(o.r,max(o.g,o.b));
  if(w>0.&&m>0.) o=m*pow(clamp(o/m,0.,1.),vec3(1.+w));
  return o;
}
`;

// Every GPU tool picks up the presets when its program is used.
if (typeof WebGL2RenderingContext !== 'undefined') {
  const proto = WebGL2RenderingContext.prototype;
  const useProgram = proto.useProgram;
  const cache = new WeakMap();
  proto.useProgram = function (program) {
    useProgram.call(this, program);
    if (!program) return;
    let loc = cache.get(program);
    if (loc === undefined) {
      const b = this.getUniformLocation(program, 'u_mixBright'), d = this.getUniformLocation(program, 'u_mixDensity');
      loc = b || d ? { b, d } : null;
      cache.set(program, loc);
    }
    if (loc) { this.uniform1f(loc.b, bright()); this.uniform1f(loc.d, dense()); }
  };
}

export function installMixPresets() {
  const anchor = document.querySelector('[data-canvas-mix="physical"]')?.parentElement;
  if (!anchor) return;
  const rows = [['brightness', 'BRIGHTNESS'], ['density', 'DENSITY']].map(([key, label]) => {
    const row = document.createElement('div');
    row.className = 'mix-preset';
    row.innerHTML = `<span>${label}</span>`;
    const buttons = [1, 2, 3, 4, 5].map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'brutal-btn';
      b.textContent = String(n);
      b.onclick = (e) => { e.stopPropagation(); setMixLevel(key, n); paint(); };
      row.appendChild(b);
      return b;
    });
    return { key, row, buttons };
  });
  anchor.after(...rows.map((r) => r.row));
  function paint() {
    const off = !!document.querySelector('[data-canvas-mix="digital"].active-btn, [data-canvas-mix="digital"].active');
    rows.forEach(({ key, row, buttons }) => {
      row.classList.toggle('mix-off', off);
      buttons.forEach((b, i) => b.classList.toggle('active-btn', level[key] === i + 1));
    });
  }
  document.addEventListener('click', () => setTimeout(paint, 60), true);
  paint();
}
