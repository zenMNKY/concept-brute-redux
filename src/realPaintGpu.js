// SPDX-License-Identifier: GPL-3.0-only
// Real Paint on WebGL2. Pigment model from Ink Studio (Copyright (C) 2026 Sora,
// GPL-3.0); soft edge fix and brightness from Reverie Paint (GPL-3.0).
// Dabs are mixed in float textures (512px tiles, one stroke long) and the
// finished rect is copied to the layer canvas, without reading pixels back.
import { current, loadColour, hexRgb } from './realPaint.js';
import { backupChunkRect } from './engine/backupPool.js';
import { hasActivePaintMask, applySelectionMaskToCtx } from './tools/selection.js';

const TILE = 512, PATCH = 128, EDGE_DARKNESS = 0.35;

const VS = `#version 300 es
uniform vec4 u_rect; uniform vec2 u_size;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  gl_Position = vec4((u_rect.xy + q * u_rect.zw) / u_size * 2.0 - 1.0, 0.0, 1.0);
}`;

const MIX = `
const float W_R[8]=float[8](0.,0.,0.,0.,0.,.34,.48,.18);
const float W_G[8]=float[8](0.,0.,.06,.56,.38,0.,0.,0.);
const float W_B[8]=float[8](.26,.66,.08,0.,0.,0.,0.,0.);
const float B_R[8]=float[8](.24,.014,.001,.001,.13,.96,1.,1.);
const float B_G[8]=float[8](.001,.001,.08,.995,1.,.65,.015,.001);
const float B_B[8]=float[8](1.,1.,.96,.52,.028,.001,.001,.06);
const float B_C[8]=float[8](.85,.995,1.,.995,.62,.002,.001,.001);
const float B_M[8]=float[8](1.,.995,.08,.001,.003,.85,1.,1.);
const float B_Y[8]=float[8](.004,.004,.02,.98,1.,1.,1.,1.);
const vec3 LUMA=vec3(.2126,.7152,.0722);
uniform float u_strength, u_brightness, u_wetness;
vec3 toLin(vec3 c){c=clamp(c,0.,1.);return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}
vec3 toSrgb(vec3 c){c=clamp(c,0.,1.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));}
float toInternal(float rm){float x=rm>.0052?(rm-.0052)/.9948:0.;return .0004+(x/(.62+.38*x))*.9986;}
float toMeasured(float ri){float r=clamp((ri-.0004)/.9986,0.,1.);return .0052+.9948*((.62*r)/max(1.-.38*r,1e-5));}
struct State{float u[8];float s;vec3 res;};
State enc(vec3 c){
  vec3 l=toLin(c);
  float rr=toInternal(l.r),gg=toInternal(l.g),bb=toInternal(l.b);
  float sc=.12+.12*sqrt(clamp(dot(l,LUMA),0.,1.))+.66*pow(clamp(max(l.r,max(l.g,l.b)),0.,1.),1./3.)
    +.18*sqrt(clamp(min(l.r,min(l.g,l.b)),0.,1.));
  float w,cc,p;int sec,pri;
  if(rr<=gg&&rr<=bb){w=rr;sec=0;if(gg<=bb){cc=gg-rr;p=bb-gg;pri=2;}else{cc=bb-rr;p=gg-bb;pri=1;}}
  else if(gg<=rr&&gg<=bb){w=gg;sec=1;if(rr<=bb){cc=rr-gg;p=bb-rr;pri=2;}else{cc=bb-gg;p=rr-bb;pri=0;}}
  else{w=bb;sec=2;if(rr<=gg){cc=rr-bb;p=gg-rr;pri=1;}else{cc=gg-bb;p=rr-gg;pri=0;}}
  State st;vec3 m=vec3(0.);
  for(int i=0;i<8;i++){
    float a=sec==0?B_C[i]:(sec==1?B_M[i]:B_Y[i]);
    float b=pri==0?B_R[i]:(pri==1?B_G[i]:B_B[i]);
    float rc=clamp(w+cc*a+p*b,.0004,.9995);
    m+=toMeasured(rc)*vec3(W_R[i],W_G[i],W_B[i]);
    st.u[i]=sc*pow((1.-rc)*(1.-rc)/(2.*rc),1./3.);
  }
  st.s=sc;st.res=l-m;return st;
}
vec3 inkMix(vec3 d,vec3 s,float t){
  State a=enc(d),b=enc(s);
  float wa=1.-t,inv=1./max(a.s*wa+b.s*t,1e-6);
  vec3 m=vec3(0.);
  for(int i=0;i<8;i++){
    float u=max((a.u[i]*wa+b.u[i]*t)*inv,0.);float k=u*u*u;
    m+=toMeasured(1./(1.+k+sqrt(k*k+2.*k)))*vec3(W_R[i],W_G[i],W_B[i]);
  }
  vec3 o=toSrgb(m+a.res*wa+b.res*t);
  if(u_strength<.995){vec3 lin=mix(d,s,t);o=clamp(lin+(o-lin)*u_strength,0.,1.);}
  return o;
}
// Mix plus Wetness (brush paint only), Brightness and the fade on thin canvas.
vec3 pigment(vec3 d,float da,vec3 s,float t,bool brushPaint){
  if(da<=.004) return s;
  if(t>=.999) return s;
  vec3 plain=mix(d,s,t);
  float tw=t;
  if(brushPaint&&u_wetness<1.){float w=u_wetness*u_wetness*t;tw=w/max(w+1.-t,1e-5);}
  vec3 m=inkMix(d,s,tw);
  if(u_brightness>0.){
    vec3 lin=toLin(m);
    float target=mix(dot(toLin(d),LUMA),dot(toLin(s),LUMA),tw),cur=dot(lin,LUMA);
    if(cur>1e-6){
      lin*=clamp((cur+u_brightness*(target-cur))/cur,1.,2.);
      lin+=(vec3(dot(lin,LUMA))-lin)*.10*u_brightness;
    }
    m=toSrgb(lin);
  }
  float x=da*8.-3.,keep=clamp(.5+x/(1.+abs(x)*1.65),0.,1.);
  return plain+(m-plain)*keep;
}`;

// One brush dab, or one smudge deposit (u_smudge).
const DAB_FS = `#version 300 es
precision highp float;
uniform sampler2D u_dst, u_tip, u_patch, u_sel, u_shadow, u_high;
uniform vec2 u_origin, u_centre; uniform float u_dab, u_angle, u_alpha, u_rate;
uniform vec3 u_colour;
uniform bool u_hasTip, u_hasSel, u_lock, u_smudge;
uniform vec2 u_relief;
out vec4 o;
${MIX}
void main(){
  ivec2 px=ivec2(gl_FragCoord.xy);
  vec4 dst=texelFetch(u_dst,px,0);
  o=dst;
  vec2 v=gl_FragCoord.xy+u_origin-u_centre;
  float c=cos(u_angle),sn=sin(u_angle);
  vec2 uv=vec2(c*v.x+sn*v.y,-sn*v.x+c*v.y)/u_dab+.5;
  if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.) return;
  float sel=u_hasSel?texelFetch(u_sel,px,0).a:1.;
  float cov,a;vec3 src;
  if(u_smudge){
    vec4 p=texture(u_patch,uv);
    cov=p.a;src=p.a>0.?p.rgb/p.a:vec3(0.);
    if(u_rate>0.&&cov>0.) src=pigment(src,1.,u_colour,u_rate,true);
  }else{
    cov=u_hasTip?texture(u_tip,uv).a:1.-smoothstep(u_dab*.5-1.,u_dab*.5,length(v));
    src=u_colour;
  }
  a=cov*u_alpha*sel;
  if(a<=0.) return;
  float da=dst.a;
  if(u_lock&&da<=0.) return;
  float outA=u_lock?da:a+da*(1.-a);
  float t=u_lock?a:a/outA;
  vec3 col=pigment(dst.rgb,da,src,t,!u_smudge);
  // Soft edge fix: a partly covered pixel may not turn darker than the paint around it.
  if(!u_smudge&&cov<.999&&da>.004){
    float full=max(u_lock?u_alpha:u_alpha/(u_alpha+da*(1.-u_alpha)),t);
    vec3 core=full<.9999?pigment(dst.rgb,da,src,full,true):src;
    float allowed=min(dot(toLin(dst.rgb),LUMA),dot(toLin(core),LUMA))*${(1 - EDGE_DARKNESS).toFixed(2)};
    vec3 lin=toLin(col);float y=dot(lin,LUMA);
    if(y<allowed&&y>1e-6) col=toSrgb(min(lin*min(4.,allowed/y),vec3(1.)));
  }
  // Impasto / oil relief, the same shadow and highlight passes as the brute brush.
  if(u_relief.x>0.||u_relief.y>0.){
    vec3 pm=col*outA;
    pm*=1.-clamp(texture(u_shadow,uv).a*u_alpha*u_relief.x*sel,0.,1.);
    float h=clamp(texture(u_high,uv).a*u_alpha*u_relief.y*sel,0.,1.);
    pm+=h*(1.-pm);
    col=outA>0.?clamp(pm/outA,0.,1.):col;
  }
  o=vec4(col,outA);
}`;

// Copy a layer tile into the pickup patch (premultiplied, in stamp space).
const PICK_FS = `#version 300 es
precision highp float;
uniform sampler2D u_dst; uniform vec2 u_origin, u_centre, u_tile; uniform float u_dab, u_angle;
out vec4 o;
void main(){
  vec2 v=(gl_FragCoord.xy/${PATCH}.0-.5)*u_dab;
  float c=cos(u_angle),sn=sin(u_angle);
  vec2 p=u_centre+vec2(c*v.x-sn*v.y,sn*v.x+c*v.y)-u_origin;
  if(p.x<0.||p.y<0.||p.x>=u_tile.x||p.y>=u_tile.y) discard;
  vec4 d=texture(u_dst,p/${TILE}.0);
  o=vec4(d.rgb*d.a,d.a);
}`;

// Carried paint = old carry, with the new pickup over it, cut to the tip.
const CARRY_FS = `#version 300 es
precision highp float;
uniform sampler2D u_old, u_new, u_tip; uniform float u_pick; uniform bool u_hasTip, u_first;
out vec4 o;
void main(){
  vec2 uv=gl_FragCoord.xy/${PATCH}.0;
  vec4 n=texture(u_new,uv)*(u_first?1.:u_pick);
  vec4 old=u_first?vec4(0.):texture(u_old,uv);
  float m=u_hasTip?texture(u_tip,uv).a:1.-smoothstep(.49,.5,length(uv-.5));
  o=(n+old*(1.-n.a))*(u_first?m:mix(1.,m,.999));
}`;

const OUT_FS = `#version 300 es
precision highp float;
uniform sampler2D u_dst; uniform vec4 u_src;
out vec4 o;
void main(){
  ivec2 p=ivec2(int(gl_FragCoord.x),int(u_src.w-(gl_FragCoord.y-(${TILE}.0-u_src.w))))+ivec2(u_src.xy);
  vec4 d=texelFetch(u_dst,p,0);
  o=vec4(d.rgb*d.a,d.a);
}`;

let G = null, failed = false;

function createGl() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE;
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  const float = !!gl.getExtension('EXT_color_buffer_float');
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const program = (fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const cache = {};
    return { p, u: (n) => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n))) };
  };
  const texture = (w, h, isFloat) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, isFloat ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, isFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const target = (w, h, isFloat) => {
    const tex = texture(w, h, isFloat), fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo };
  };
  const g = {
    canvas, gl, float,
    dab: program(DAB_FS), pick: program(PICK_FS), carry: program(CARRY_FS), out: program(OUT_FS),
    texture, target,
    scratchTile: target(TILE, TILE, float),
    pickup: target(PATCH, PATCH, float),
    patch: [target(PATCH, PATCH, float), target(PATCH, PATCH, float)],
    small: target(8, 8, float),
    tip: texture(1, 1, false), shadow: texture(1, 1, false), high: texture(1, 1, false),
    tiles: new Map(), pool: [], carried: false,
    scratch: document.createElement('canvas')
  };
  g.scratch.width = g.scratch.height = TILE;
  canvas.addEventListener('webglcontextlost', () => { G = null; });
  return g;
}

function getGl() {
  if (G && !G.gl.isContextLost()) return G;
  if (failed) return null;
  try { G = createGl(); } catch (err) { console.warn('Real Paint GPU unavailable:', err); failed = true; G = null; }
  return G;
}

export function resetRealPaintGpu() {
  if (!G) return;
  for (const t of G.tiles.values()) G.pool.push(t);
  G.tiles.clear();
  G.carried = false;
}

function upload(g, tex, source) {
  const gl = g.gl;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
}

function getTile(g, engine, cx, cy, tx, ty, layer) {
  const key = `${cx},${cy},${layer},${tx},${ty}`;
  let t = g.tiles.get(key);
  if (t) return t;
  const chunk = engine._getChunk(cx, cy);
  const cv = chunk?.canvases?.[layer];
  if (!cv) return null;
  const x = tx * TILE, y = ty * TILE;
  const w = Math.min(TILE, cv.width - x), h = Math.min(TILE, cv.height - y);
  if (w <= 0 || h <= 0) return null;
  const gl = g.gl;
  t = g.pool.pop() || { ...g.target(TILE, TILE, g.float), sel: null };
  const s = g.scratch.getContext('2d');
  s.clearRect(0, 0, TILE, TILE);
  s.drawImage(cv, x, y, w, h, 0, 0, w, h);
  gl.bindTexture(gl.TEXTURE_2D, t.tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, g.float ? gl.FLOAT : gl.UNSIGNED_BYTE, g.scratch);
  const lx = engine.isStatic ? -engine.staticWidth / 2 : cx * engine.chunkSize;
  const ly = engine.isStatic ? -engine.staticHeight / 2 : cy * engine.chunkSize;
  const scale = engine.isStatic ? engine.dpiScale || 1 : 1;
  const hasSel = hasActivePaintMask(engine);
  if (hasSel) {
    s.clearRect(0, 0, TILE, TILE);
    s.fillRect(0, 0, w, h);
    applySelectionMaskToCtx(engine, s, lx + x / scale, ly + y / scale, 0, 0, w, h, scale, 'destination-in');
    if (!t.sel) t.sel = g.texture(TILE, TILE, false);
    upload(g, t.sel, g.scratch);
  }
  Object.assign(t, { chunk, cx, cy, layer, x, y, w, h, hasSel, ox: x + lx * scale, oy: y + ly * scale, dirty: null });
  g.tiles.set(key, t);
  return t;
}

// Tiles under a square around a stamp (device pixels).
function tilesUnder(g, engine, x, y, reach, layer) {
  const scale = engine.isStatic ? engine.dpiScale || 1 : 1;
  const cs = engine.chunkSize, out = [];
  const xs = engine.isStatic ? [0, 0] : [Math.floor((x - reach) / cs), Math.floor((x + reach) / cs)];
  const ys = engine.isStatic ? [0, 0] : [Math.floor((y - reach) / cs), Math.floor((y + reach) / cs)];
  for (let cx = xs[0]; cx <= xs[1]; cx++) {
    for (let cy = ys[0]; cy <= ys[1]; cy++) {
      const lx = engine.isStatic ? -engine.staticWidth / 2 : cx * cs;
      const ly = engine.isStatic ? -engine.staticHeight / 2 : cy * cs;
      const x0 = Math.floor((x - reach - lx) * scale), x1 = Math.ceil((x + reach - lx) * scale);
      const y0 = Math.floor((y - reach - ly) * scale), y1 = Math.ceil((y + reach - ly) * scale);
      const max = engine.isStatic ? Infinity : Math.ceil(cs * scale);
      for (let tx = Math.max(0, Math.floor(x0 / TILE)); tx * TILE < Math.min(x1, max); tx++) {
        for (let ty = Math.max(0, Math.floor(y0 / TILE)); ty * TILE < Math.min(y1, max); ty++) {
          const t = getTile(g, engine, cx, cy, tx, ty, layer);
          if (!t) continue;
          const rx = Math.max(0, x0 - t.x), ry = Math.max(0, y0 - t.y);
          const rw = Math.min(t.w, x1 - t.x) - rx, rh = Math.min(t.h, y1 - t.y) - ry;
          if (rw > 0 && rh > 0) out.push({ t, rx, ry, rw, rh });
        }
      }
    }
  }
  return out;
}

const bind = (gl, unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); };

// Draw a dab program over the rect of each tile, then copy the rect back.
function drawDab(g, parts, set) {
  const gl = g.gl, P = g.dab;
  for (const { t, rx, ry, rw, rh } of parts) {
    gl.useProgram(P.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.scratchTile.fbo);
    gl.viewport(0, 0, TILE, TILE);
    ['u_dst', 'u_tip', 'u_patch', 'u_sel', 'u_shadow', 'u_high'].forEach((n, i) => gl.uniform1i(P.u(n), i));
    bind(gl, 0, t.tex); bind(gl, 1, g.tip); bind(gl, 2, set.patch || g.tip);
    bind(gl, 3, t.hasSel ? t.sel : g.tip); bind(gl, 4, g.shadow); bind(gl, 5, g.high);
    gl.uniform4f(P.u('u_rect'), rx, ry, rw, rh);
    gl.uniform2f(P.u('u_size'), TILE, TILE);
    gl.uniform2f(P.u('u_origin'), t.ox, t.oy);
    gl.uniform2f(P.u('u_centre'), set.x, set.y);
    gl.uniform1f(P.u('u_dab'), set.size);
    gl.uniform1f(P.u('u_angle'), set.angle);
    gl.uniform1f(P.u('u_alpha'), set.alpha);
    gl.uniform1f(P.u('u_rate'), set.rate || 0);
    gl.uniform3fv(P.u('u_colour'), set.colour);
    gl.uniform1i(P.u('u_hasTip'), set.hasTip ? 1 : 0);
    gl.uniform1i(P.u('u_hasSel'), t.hasSel ? 1 : 0);
    gl.uniform1i(P.u('u_lock'), set.lock ? 1 : 0);
    gl.uniform1i(P.u('u_smudge'), set.patch ? 1 : 0);
    gl.uniform2f(P.u('u_relief'), set.relief?.[0] || 0, set.relief?.[1] || 0);
    gl.uniform1f(P.u('u_strength'), set.p.strength);
    gl.uniform1f(P.u('u_brightness'), set.p.brightness);
    gl.uniform1f(P.u('u_wetness'), set.p.wetness);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, g.scratchTile.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fbo);
    gl.blitFramebuffer(rx, ry, rx + rw, ry + rh, rx, ry, rx + rw, ry + rh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    const d = t.dirty || (t.dirty = { x0: TILE, y0: TILE, x1: 0, y1: 0 });
    d.x0 = Math.min(d.x0, rx); d.y0 = Math.min(d.y0, ry);
    d.x1 = Math.max(d.x1, rx + rw); d.y1 = Math.max(d.y1, ry + rh);
  }
}

// Average colour under a dab. Only the Dirty Brush needs it (it reads pixels back).
function under(g, parts) {
  const gl = g.gl;
  const { t, rx, ry, rw, rh } = parts.reduce((a, b) => (a.rw * a.rh > b.rw * b.rh ? a : b));
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.fbo);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, g.small.fbo);
  gl.blitFramebuffer(rx, ry, rx + rw, ry + rh, 0, 0, 8, 8, gl.COLOR_BUFFER_BIT, gl.LINEAR);
  gl.bindFramebuffer(gl.FRAMEBUFFER, g.small.fbo);
  const d = g.float ? new Float32Array(256) : new Uint8Array(256);
  gl.readPixels(0, 0, 8, 8, gl.RGBA, g.float ? gl.FLOAT : gl.UNSIGNED_BYTE, d);
  const n = g.float ? 1 : 255;
  let r = 0, gr = 0, b = 0, a = 0;
  for (let i = 0; i < 256; i += 4) {
    const al = d[i + 3] / n;
    r += (d[i] / n) * al; gr += (d[i + 1] / n) * al; b += (d[i + 2] / n) * al; a += al;
  }
  return a > 0.01 ? [r / a, gr / a, b / a] : null;
}

// Copy what changed back to the layer canvases.
function present(g, engine) {
  const gl = g.gl, P = g.out;
  for (const t of g.tiles.values()) {
    if (!t.dirty) continue;
    const { x0, y0, x1, y1 } = t.dirty, w = x1 - x0, h = y1 - y0;
    t.dirty = null;
    const rect = { x: t.x + x0, y: t.y + y0, w, h };
    const id = `${t.cx},${t.cy}`;
    if (engine.isDrawing || engine._isEndingStroke) backupChunkRect(engine, t.chunk, id, rect, { layer: t.layer });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, TILE - h, w, h); // top-left of the canvas
    gl.useProgram(P.p);
    bind(gl, 0, t.tex);
    gl.uniform1i(P.u('u_dst'), 0);
    gl.uniform4f(P.u('u_src'), x0, y0, w, h);
    gl.uniform4f(P.u('u_rect'), 0, 0, w, h);
    gl.uniform2f(P.u('u_size'), w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const ctx = t.chunk.ctxs[t.layer];
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(rect.x, rect.y, w, h);
    ctx.drawImage(g.canvas, 0, 0, w, h, rect.x, rect.y, w, h);
    ctx.restore();
    engine._markDirty(id, t.layer, false, false, false, false, rect);
    engine.gpuRenderer?.markChunkLayerDirty(t.chunk, t.layer, rect);
  }
}

// Brute brush. Returns false when WebGL2 can't be used.
export function gpuBrush(engine, stamps, flow, tip, relief) {
  const g = getGl();
  const layer = engine.activeLayer;
  if (!g) return false;
  if (!layer) return true;
  const scale = engine.isStatic ? engine.dpiScale || 1 : 1;
  if (tip) upload(g, g.tip, tip);
  if (relief?.enabled) { upload(g, g.shadow, relief.shadowCanvas); upload(g, g.high, relief.highlightCanvas); }
  const lock = !!engine.layerSettings[layer]?.alphaLock;
  for (const st of stamps) {
    const size = Math.max(1, st.size), angle = st.angle || 0;
    const parts = tilesUnder(g, engine, st.x, st.y, size * (angle ? 0.725 : 0.5) + 2, layer);
    if (!parts.length) continue;
    const p = current(engine.app, st.x, st.y);
    const colour = loadColour(hexRgb(st.color || engine.brush.color), p.amount > 0 ? under(g, parts) : null, p);
    drawDab(g, parts, {
      p, colour, x: st.x * scale, y: st.y * scale, size: size * scale, angle, lock, hasTip: !!tip,
      alpha: Math.max(0, Math.min(1, flow * (st.opacity ?? 1) * (engine.brush.opacity ?? 1))),
      relief: relief?.enabled ? [relief.shadowWeight, relief.highlightWeight] : null
    });
  }
  present(g, engine);
  return true;
}

// Brute smudge: deposit the carried paint, then pick up again, like bruteSmudge.js.
export function gpuSmudge(engine, stamps, flow, opacity, tip) {
  const g = getGl();
  const layer = engine.activeLayer;
  if (!g) return false;
  if (!layer) return true;
  const gl = g.gl;
  const scale = engine.isStatic ? engine.dpiScale || 1 : 1;
  if (tip) upload(g, g.tip, tip);
  const lock = !!engine.layerSettings[layer]?.alphaLock;
  for (const st of stamps) {
    const size = Math.max(2, st.size), angle = st.angle || 0;
    const parts = tilesUnder(g, engine, st.x, st.y, size * (angle ? 0.725 : 0.5) + 2, layer);
    if (!parts.length) continue;
    const eff = Math.max(0.01, Math.min(1, st.opacity !== undefined ? st.opacity * (engine.brush.opacity ?? 1) : opacity));
    const p = current(engine.app, st.x, st.y);
    const centre = { x: st.x * scale, y: st.y * scale, size: size * scale, angle };
    if (g.carried) {
      let colour = [0, 0, 0];
      if (p.colourRate > 0) colour = loadColour(hexRgb(engine.brush.color), p.amount > 0 ? under(g, parts) : null, p);
      drawDab(g, parts, {
        ...centre, p, colour, rate: p.colourRate, lock, patch: g.patch[0].tex,
        alpha: Math.min(1, flow * (engine.brush.smudgeFlowBoost ?? 10) * eff)
      });
    }
    // pick up
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.pickup.fbo);
    gl.viewport(0, 0, PATCH, PATCH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(g.pick.p);
    for (const { t } of parts) {
      bind(gl, 0, t.tex);
      gl.uniform1i(g.pick.u('u_dst'), 0);
      gl.uniform4f(g.pick.u('u_rect'), 0, 0, PATCH, PATCH);
      gl.uniform2f(g.pick.u('u_size'), PATCH, PATCH);
      gl.uniform2f(g.pick.u('u_origin'), t.ox, t.oy);
      gl.uniform2f(g.pick.u('u_tile'), t.w, t.h);
      gl.uniform2f(g.pick.u('u_centre'), centre.x, centre.y);
      gl.uniform1f(g.pick.u('u_dab'), centre.size);
      gl.uniform1f(g.pick.u('u_angle'), angle);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const C = g.carry;
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.patch[1].fbo);
    gl.useProgram(C.p);
    bind(gl, 0, g.patch[0].tex); bind(gl, 1, g.pickup.tex); bind(gl, 2, g.tip);
    gl.uniform1i(C.u('u_old'), 0); gl.uniform1i(C.u('u_new'), 1); gl.uniform1i(C.u('u_tip'), 2);
    gl.uniform4f(C.u('u_rect'), 0, 0, PATCH, PATCH);
    gl.uniform2f(C.u('u_size'), PATCH, PATCH);
    const pickMul = engine.brush.smudgePickup ?? 2;
    gl.uniform1f(C.u('u_pick'), Math.max(0, Math.min(1, (0.3 + flow * 0.4 * pickMul) * (1.1 - eff * 0.8))));
    gl.uniform1i(C.u('u_hasTip'), tip ? 1 : 0);
    gl.uniform1i(C.u('u_first'), g.carried ? 0 : 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    g.patch.reverse();
    g.carried = true;
  }
  present(g, engine);
  return true;
}
