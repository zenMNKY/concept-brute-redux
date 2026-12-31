/**
 * Mixbox-Style Spectral Pigment Recipe Definitions
 *
 * This file defines the extra 8 colour pigments that sit on top of the
 * existing 4-pigment Mixbox kernel. Each entry maps an id → name → hex sRGB.
 *
 * Latent conversion is pre-computed via `srgb01ToLatent()` and stored in
 * `PIGMENT_LATENTS[id] = [wW, wY, wM, wB, rR, rG, rB]`.
 *
 * The original 4-pigment Mixbox kernel (titanium white, hansa yellow,
 * quinacridone rose, phthalo blue) remains untouched as the base palette;
 * this file only adds a UI layer on top.
 */

import { srgb01ToLatent } from './mixbox.js';

const _latTmp = new Float64Array(7); // wW, wY, wM, wB, rR, rG, rB

// --- Pigment definitions -------------------------------------------------
const PIGMENTS = [
  { id: 'vermilion',   name: 'Vermilion Red',    group: 'red',     hex: '#E34234' },
  { id: 'crimson',     name: 'Crimson Red',      group: 'red',     hex: '#DC143C' },
  { id: 'lemon',       name: 'Lemon Yellow',     group: 'yellow',  hex: '#FFF700' },
  { id: 'ochre',       name: 'Yellow Ochre',     group: 'yellow',  hex: '#CC7722' },
  { id: 'cerulean',    name: 'Cerulean Blue',    group: 'blue',    hex: '#2A52BE' },
  { id: 'prussian',    name: 'Prussian Blue',    group: 'blue',    hex: '#003153' },
  { id: 'zinc',        name: 'Zinc White',       group: 'white',   hex: '#FEFEFE' },
  { id: 'flake',       name: 'Flake White',      group: 'white',   hex: '#F8F4E6' },
];

export const PIGMENT_GROUPS = {
  red:   [{ id: 'vermilion',   name: 'Vermilion Red',   hex: '#E34234' }, { id: 'crimson',   name: 'Crimson Red',   hex: '#DC143C' }],
  yellow:[{ id: 'lemon',       name: 'Lemon Yellow',     hex: '#FFF700' }, { id: 'ochre',     name: 'Yellow Ochre',    hex: '#CC7722' }],
  blue:  [{ id: 'cerulean',    name: 'Cerulean Blue',    hex: '#2A52BE' }, { id: 'prussian',  name: 'Prussian Blue',    hex: '#003153' }],
  white: [{ id: 'zinc',        name: 'Zinc White',       hex: '#FEFEFE' }, { id: 'flake',     name: 'Flake White',      hex: '#F8F4E6' }],
};

// Precomputed latents for every pigment id (wW, wY, wM, wB, rR, rG, rB).
export const PIGMENT_LATENTS = {};
for (const group of Object.values(PIGMENT_GROUPS)) {
  for (const p of group) {
    const hex = p.hex.replace('#', '');
    const r = ((parseInt(hex.slice(0, 2), 16)) / 255);
    const g = ((parseInt(hex.slice(2, 4), 16)) / 255);
    const b = ((parseInt(hex.slice(4, 6), 16)) / 255);
    srgb01ToLatent(r, g, b, _latTmp, 0);
    PIGMENT_LATENTS[p.id] = Float64Array.from(_latTmp);
  }
}

// Base palette from Mixbox (top row of swatches) — kept unchanged.
export const BASE_PALETTE = [
  { id: 'titanium', name: 'Titanium White',   hex: '#FFFFFF' },
  { id: 'hansa',    name: 'Hansa Yellow',     hex: '#F2D13A' },
  { id: 'quin',     name: 'Quinacridone Rose',hex: '#C51E8E' },
  { id: 'phthalo',  name: 'Phthalo Blue',     hex: '#0F4C81' },
];

export function getPigment(id) {
  return PIGMENT_LATENTS[id];
}

export function allPigments() {
  const out = [];
  for (const group of Object.values(PIGMENT_GROUPS)) {
    for (const p of group) {
      out.push({ id: p.id, name: p.name });
    }
  }
  return out;
}
