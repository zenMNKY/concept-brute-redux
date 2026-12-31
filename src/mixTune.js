// Brightness and Density presets for Physical mixing.
// Mixbox applies density in its spectral reflectance decoder. The legacy
// tuneMix helper remains for the separate MyPaint spectral blend path.
const BRIGHTNESS = [0, 0.05, 0.10, 0.18, 0.25];
const DENSITY = [0, 0.1625, 0.325, 0.4875, 0.65];
const KEY = 'brute_mix_tune_v1';
let level = { brightness: 1, density: 1 };
try { level = { ...level, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) {}

let owner = null; // the app, to know the mixing mode
const digital = () => owner?.palette?.config?.canvasMixMode === 'digital';
const bright = () => (digital() ? 0 : BRIGHTNESS[level.brightness - 1] || 0);
const dense = () => (digital() ? 0 : DENSITY[level.density - 1] || 0);
export const mixTuned = () => bright() > 0 || dense() > 0;
export const getMixBrightness = () => bright();
export const getMixDensity = () => dense();
export const getMixLevel = (k) => level[k];
export function setMixLevel(k, n) {
  level[k] = n;
  try { localStorage.setItem(KEY, JSON.stringify(level)); } catch (_) {}
}

const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const srgb = (v) => (v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * Math.pow(Math.min(1, v), 1 / 2.4) - 0.055);
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// rgb (sRGB 0..1, changed in place) is the mix of a and b at t.
export function tuneMixBrightness(rgb, a, b, t) {
  const k = bright();
  if (k <= 0) return rgb;
  let r = lin(rgb[0]), g = lin(rgb[1]), bl = lin(rgb[2]);
  const target = (1 - t) * luma(lin(a[0]), lin(a[1]), lin(a[2])) + t * luma(lin(b[0]), lin(b[1]), lin(b[2]));
  const current = luma(r, g, bl);
  if (current > 1e-6) {
    const gain = Math.min(2, Math.max(1, (current + k * (target - current)) / current));
    r *= gain; g *= gain; bl *= gain;
    const grey = luma(r, g, bl);
    r += (grey - r) * 0.1 * k;
    g += (grey - g) * 0.1 * k;
    bl += (grey - bl) * 0.1 * k;
    rgb[0] = srgb(r); rgb[1] = srgb(g); rgb[2] = srgb(bl);
  }
  return rgb;
}

export function tuneMix(rgb, a, b, t) {
  if (bright() > 0) tuneMixBrightness(rgb, a, b, t);
  const d = dense();
  if (d > 0) deepen(rgb, a, b, d * 4 * t * (1 - t));
  return rgb;
}

function oklab(c) {
  const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function linearFrom(L, A, B) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
const inGamut = (v) => v.every((x) => x >= -0.001 && x <= 1.001);

function deepen(rgb, a, b, amount) {
  const mix = oklab(rgb), pa = oklab(a), pb = oklab(b);
  const chroma = Math.hypot(mix[1], mix[2]);
  const L = mix[0] + (Math.min(mix[0], pa[0], pb[0]) - mix[0]) * amount;
  // A near-grey mix has no dependable hue, so it is not saturated.
  const g = Math.min(1, Math.max(0, (chroma - 0.01) / 0.03));
  const target = Math.max(chroma, Math.hypot(pa[1], pa[2]), Math.hypot(pb[1], pb[2]));
  let k = chroma > 1e-5 ? 1 + ((target / chroma) - 1) * amount * g * g * (3 - 2 * g) : 1;
  let out = linearFrom(L, mix[1] * k, mix[2] * k);
  if (!inGamut(out)) { // ease saturation instead of clipping channels
    let lo = 0, hi = k;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(linearFrom(L, mix[1] * mid, mix[2] * mid))) lo = mid; else hi = mid;
    }
    out = linearFrom(L, mix[1] * lo, mix[2] * lo);
  }
  rgb[0] = srgb(out[0]); rgb[1] = srgb(out[1]); rgb[2] = srgb(out[2]);
  return rgb;
}

// Subtractive saturation for the HSV filter's Density slider.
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

export function installMixPresets(app) {
  owner = app;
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
    const off = digital();
    rows.forEach(({ key, row, buttons }) => {
      row.classList.toggle('mix-off', off);
      buttons.forEach((b, i) => {
        b.classList.toggle('active-btn', level[key] === i + 1);
        b.disabled = off;
      });
    });
  }
  document.addEventListener('click', () => setTimeout(paint, 60), true);
  paint();
}
