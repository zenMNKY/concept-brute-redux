// SPDX-License-Identifier: GPL-3.0-only
// "Real Paint" colour mixing: Ink Studio's pigment model (natural_paint/pigment.rs,
// Copyright (C) 2026 Sora, GPL-3.0), via Reverie Paint. It replaces only the
// mixing function that Physical mode uses, so tools behave the same in both.

const BANDS = 8, K1 = 0.0052, K2 = 0.38, FLOOR_R = 0.0004, SPAN_R = 0.999 - FLOOR_R;
const W_R = [0, 0, 0, 0, 0, 0.34, 0.48, 0.18];
const W_G = [0, 0, 0.06, 0.56, 0.38, 0, 0, 0];
const W_B = [0.26, 0.66, 0.08, 0, 0, 0, 0, 0];
const B_R = [0.24, 0.014, 0.001, 0.001, 0.13, 0.96, 1, 1];
const B_G = [0.001, 0.001, 0.08, 0.995, 1, 0.65, 0.015, 0.001];
const B_B = [1, 1, 0.96, 0.52, 0.028, 0.001, 0.001, 0.06];
const B_C = [0.85, 0.995, 1, 0.995, 0.62, 0.002, 0.001, 0.001];
const B_M = [1, 0.995, 0.08, 0.001, 0.003, 0.85, 1, 1];
const B_Y = [0.004, 0.004, 0.02, 0.98, 1, 1, 1, 1];
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const toSrgb = (c) => { const v = clamp01(c); return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
const toInternal = (rm) => { const x = rm > K1 ? (rm - K1) / (1 - K1) : 0; return FLOOR_R + (x / ((1 - K2) + K2 * x)) * SPAN_R; };
const toMeasured = (ri) => { const r = clamp01((ri - FLOOR_R) / SPAN_R); return K1 + (1 - K1) * (((1 - K2) * r) / Math.max(1 - K2 * r, 1e-5)); };
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

const states = new Map();
function encode(sr, sg, sb) {
  const key = ((sr * 1023 + 0.5) | 0) * 1048576 + ((sg * 1023 + 0.5) | 0) * 1024 + ((sb * 1023 + 0.5) | 0);
  let st = states.get(key);
  if (st) return st;
  const lr = toLin(sr), lg = toLin(sg), lb = toLin(sb);
  const rr = toInternal(lr), gg = toInternal(lg), bb = toInternal(lb);
  const scatter = 0.12 + 0.12 * Math.sqrt(clamp01(luma(lr, lg, lb))) +
    0.66 * Math.cbrt(clamp01(Math.max(lr, lg, lb))) + 0.18 * Math.sqrt(clamp01(Math.min(lr, lg, lb)));
  let w, c, p, sec, pri;
  if (rr <= gg && rr <= bb) {
    w = rr; sec = B_C;
    if (gg <= bb) { c = gg - rr; p = bb - gg; pri = B_B; } else { c = bb - rr; p = gg - bb; pri = B_G; }
  } else if (gg <= rr && gg <= bb) {
    w = gg; sec = B_M;
    if (rr <= bb) { c = rr - gg; p = bb - rr; pri = B_B; } else { c = bb - gg; p = rr - bb; pri = B_R; }
  } else {
    w = bb; sec = B_Y;
    if (rr <= gg) { c = rr - bb; p = gg - rr; pri = B_G; } else { c = gg - bb; p = rr - gg; pri = B_R; }
  }
  const u = new Float64Array(BANDS);
  let br = 0, bg = 0, bl = 0;
  for (let i = 0; i < BANDS; i++) {
    const rc = Math.min(0.9995, Math.max(FLOOR_R, w + c * sec[i] + p * pri[i]));
    const rm = toMeasured(rc);
    br += rm * W_R[i]; bg += rm * W_G[i]; bl += rm * W_B[i];
    u[i] = scatter * Math.cbrt(((1 - rc) * (1 - rc)) / (2 * rc));
  }
  st = { u, s: scatter, rr: lr - br, rg: lg - bg, rb: lb - bl };
  if (states.size > 8192) states.clear();
  states.set(key, st);
  return st;
}

// Mix two sRGB colours (0..1 arrays), t = amount of the second.
export function inkMix(da, sa, t) {
  const a = encode(da[0], da[1], da[2]), b = encode(sa[0], sa[1], sa[2]);
  const wa = 1 - t, inv = 1 / Math.max(a.s * wa + b.s * t, 1e-6);
  let r = 0, g = 0, bl = 0;
  for (let i = 0; i < BANDS; i++) {
    const u = Math.max((a.u[i] * wa + b.u[i] * t) * inv, 0);
    const k = u * u * u;
    const rm = toMeasured(1 / (1 + k + Math.sqrt(k * k + 2 * k)));
    r += rm * W_R[i]; g += rm * W_G[i]; bl += rm * W_B[i];
  }
  return [toSrgb(r + a.rr * wa + b.rr * t), toSrgb(g + a.rg * wa + b.rg * t), toSrgb(bl + a.rb * wa + b.rb * t)];
}

// Cached version for per-pixel CPU work: the pigment result is kept as its
// difference from a plain blend of 6-bit colours.
const deltas = new Map();
const out = [0, 0, 0];
export function inkMixFast(d, s, t) {
  const tq = Math.max(1, Math.min(31, Math.round(t * 32)));
  const d0 = (d[0] * 63 + 0.5) | 0, d1 = (d[1] * 63 + 0.5) | 0, d2 = (d[2] * 63 + 0.5) | 0;
  const s0 = (s[0] * 63 + 0.5) | 0, s1 = (s[1] * 63 + 0.5) | 0, s2 = (s[2] * 63 + 0.5) | 0;
  const key = ((d0 * 4096 + d1 * 64 + d2) * 262144 + (s0 * 4096 + s1 * 64 + s2)) * 32 + tq;
  let dl = deltas.get(key);
  if (!dl) {
    const dq = [d0 / 63, d1 / 63, d2 / 63], sq = [s0 / 63, s1 / 63, s2 / 63], tt = tq / 32;
    const m = inkMix(dq, sq, tt);
    dl = [0, 1, 2].map((k) => m[k] - (dq[k] + (sq[k] - dq[k]) * tt));
    if (deltas.size > 150000) deltas.clear();
    deltas.set(key, dl);
  }
  const fade = Math.max(0, Math.min(1, t * 32, (1 - t) * 32));
  for (let k = 0; k < 3; k++) out[k] = clamp01(d[k] + (s[k] - d[k]) * t + dl[k] * fade);
  return out;
}

// The same mix for shaders. It is spliced into the shared mixing chunk.
const list = (a) => `float[8](${a.map((v) => v.toFixed(3)).join(',')})`;
export const GLSL_INK_MIX = `
uniform int u_realMix;
const float INK_WR[8]=${list(W_R)}, INK_WG[8]=${list(W_G)}, INK_WB[8]=${list(W_B)};
const float INK_BR[8]=${list(B_R)}, INK_BG[8]=${list(B_G)}, INK_BB[8]=${list(B_B)};
const float INK_BC[8]=${list(B_C)}, INK_BM[8]=${list(B_M)}, INK_BY[8]=${list(B_Y)};
vec3 inkToLin(vec3 c){c=clamp(c,0.,1.);return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}
vec3 inkToSrgb(vec3 c){c=clamp(c,0.,1.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));}
float inkInternal(float rm){float x=rm>.0052?(rm-.0052)/.9948:0.;return .0004+(x/(.62+.38*x))*.9986;}
float inkMeasured(float ri){float r=clamp((ri-.0004)/.9986,0.,1.);return .0052+.9948*((.62*r)/max(1.-.38*r,1e-5));}
float inkEncode(vec3 c, out float u[8], out vec3 res){
  vec3 l=inkToLin(c);
  float rr=inkInternal(l.r),gg=inkInternal(l.g),bb=inkInternal(l.b);
  float sc=.12+.12*sqrt(clamp(dot(l,vec3(.2126,.7152,.0722)),0.,1.))+.66*pow(clamp(max(l.r,max(l.g,l.b)),0.,1.),1./3.)
    +.18*sqrt(clamp(min(l.r,min(l.g,l.b)),0.,1.));
  float w,cc,p;int sec,pri;
  if(rr<=gg&&rr<=bb){w=rr;sec=0;if(gg<=bb){cc=gg-rr;p=bb-gg;pri=2;}else{cc=bb-rr;p=gg-bb;pri=1;}}
  else if(gg<=rr&&gg<=bb){w=gg;sec=1;if(rr<=bb){cc=rr-gg;p=bb-rr;pri=2;}else{cc=bb-gg;p=rr-bb;pri=0;}}
  else{w=bb;sec=2;if(rr<=gg){cc=rr-bb;p=gg-rr;pri=1;}else{cc=gg-bb;p=rr-gg;pri=0;}}
  vec3 m=vec3(0.);
  for(int i=0;i<8;i++){
    float a=sec==0?INK_BC[i]:(sec==1?INK_BM[i]:INK_BY[i]);
    float b=pri==0?INK_BR[i]:(pri==1?INK_BG[i]:INK_BB[i]);
    float rc=clamp(w+cc*a+p*b,.0004,.9995);
    m+=inkMeasured(rc)*vec3(INK_WR[i],INK_WG[i],INK_WB[i]);
    u[i]=sc*pow((1.-rc)*(1.-rc)/(2.*rc),1./3.);
  }
  res=l-m;return sc;
}
vec3 inkLerp(vec3 d,vec3 s,float t){
  float ua[8];float ub[8];vec3 ra,rb;
  float sa=inkEncode(d,ua,ra),sb=inkEncode(s,ub,rb);
  float wa=1.-t,inv=1./max(sa*wa+sb*t,1e-6);
  vec3 m=vec3(0.);
  for(int i=0;i<8;i++){
    float u=max((ua[i]*wa+ub[i]*t)*inv,0.);float k=u*u*u;
    m+=inkMeasured(1./(1.+k+sqrt(k*k+2.*k)))*vec3(INK_WR[i],INK_WG[i],INK_WB[i]);
  }
  return inkToSrgb(m+ra*wa+rb*t);
}
`;

// Every GPU tool gets the switch without each of them having to set it.
let real = false;
export const isRealMix = () => real;
export const setRealMix = (on) => { real = !!on; };
if (typeof WebGL2RenderingContext !== 'undefined') {
  const proto = WebGL2RenderingContext.prototype;
  const useProgram = proto.useProgram;
  const locations = new WeakMap();
  proto.useProgram = function (program) {
    useProgram.call(this, program);
    if (!program) return;
    let loc = locations.get(program);
    if (loc === undefined) { loc = this.getUniformLocation(program, 'u_realMix'); locations.set(program, loc); }
    if (loc) this.uniform1i(loc, real ? 1 : 0);
  };
}
