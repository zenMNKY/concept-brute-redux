// The pigments the mixing kernel can be built from: one white, yellow, red and
// blue at a time. The first row is the original set.
import { setMixPigments } from './mixbox.js';

const GROUPS = ['white', 'yellow', 'red', 'blue'];

// k: absorption in 8 bands from violet (415 nm) to deep red (665 nm).
// The originals must match the constants in mixbox.js. gain: white strength.
const PIGMENTS = {
  white: [
    { id: 'titanium', name: 'Titanium White', hex: '#FFFFFF', gain: 1.0, k: [0.08, 0.08, 0.08, 0.08, 0.08, 0.08, 0.08, 0.08] },
    { id: 'zinc', name: 'Zinc White', hex: '#F1F6FA', gain: 0.45, k: [0.08, 0.06, 0.06, 0.06, 0.07, 0.08, 0.09, 0.10] },
    { id: 'flake', name: 'Flake White', hex: '#F3EBCF', gain: 0.75, k: [0.55, 0.36, 0.20, 0.12, 0.08, 0.07, 0.06, 0.06] },
  ],
  yellow: [
    { id: 'hansa', name: 'Hansa Yellow', hex: '#F2D13A', k: [5.515, 5.46, 5.295, 0.125, 0.015, 0.015, 0.015, 0.015] },
    { id: 'lemon', name: 'Lemon Yellow', hex: '#FFF44F', k: [5.0, 4.2, 1.6, 0.03, 0.02, 0.05, 0.08, 0.10] },
    { id: 'ochre', name: 'Yellow Ochre', hex: '#CC8E2E', k: [3.8, 3.4, 2.6, 1.35, 0.70, 0.36, 0.25, 0.20] },
  ],
  red: [
    { id: 'quin', name: 'Quinacridone Rose', hex: '#C51E8E', k: [0.015, 0.07, 0.235, 5.24, 5.075, 1.005, 0.07, 0.015] },
    { id: 'vermilion', name: 'Vermilion', hex: '#E34234', k: [3.4, 4.2, 4.8, 5.0, 3.9, 0.45, 0.06, 0.03] },
    { id: 'crimson', name: 'Crimson', hex: '#B0103C', k: [0.9, 1.6, 3.4, 5.4, 5.4, 2.6, 0.18, 0.03] },
  ],
  blue: [
    { id: 'phthalo', name: 'Phthalo Blue', hex: '#0F4C81', k: [0.015, 0.015, 0.015, 0.18, 0.455, 4.525, 5.46, 5.515] },
    { id: 'cerulean', name: 'Cerulean Blue', hex: '#2A8FC4', k: [0.45, 0.18, 0.06, 0.12, 0.85, 2.3, 3.2, 3.4] },
    { id: 'prussian', name: 'Prussian Blue', hex: '#003153', k: [1.3, 1.0, 1.0, 1.5, 3.2, 5.5, 5.5, 5.5] },
  ],
};

const KEY = 'brute_pigments_v1';
const original = () => GROUPS.map((g) => PIGMENTS[g][0].id);
let selected = original();
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (Array.isArray(saved)) selected = selected.map((id, i) => (PIGMENTS[GROUPS[i]].some((p) => p.id === saved[i]) ? saved[i] : id));
} catch (_) {}

const picked = (i) => PIGMENTS[GROUPS[i]].find((p) => p.id === selected[i]);

function apply() {
  const delta = new Float32Array(32);
  GROUPS.forEach((g, i) => {
    const p = picked(i);
    p.k.forEach((v, band) => { delta[i * 8 + band] = v - PIGMENTS[g][0].k[band]; });
  });
  setMixPigments(delta, picked(0).gain - 1);
}

function select(next) {
  selected = next;
  try { localStorage.setItem(KEY, JSON.stringify(selected)); } catch (_) {}
  apply();
  renderPigmentGrid();
}

export const resetPigments = () => select(original());

export function renderPigmentGrid() {
  const grid = document.getElementById('cs-pigment-grid');
  if (!grid) return;
  grid.textContent = '';
  for (const g of GROUPS) {
    const head = document.createElement('div');
    head.className = 'pigment-head';
    head.textContent = `${g.toUpperCase()}S`;
    grid.appendChild(head);
  }
  for (let row = 0; row < 3; row++) {
    GROUPS.forEach((g, i) => {
      const p = PIGMENTS[g][row];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pigment-swatch';
      btn.style.background = p.hex;
      btn.title = p.name;
      btn.setAttribute('aria-label', p.name);
      btn.setAttribute('aria-pressed', String(selected[i] === p.id));
      btn.onclick = () => select(selected.map((id, j) => (j === i ? p.id : id)));
      grid.appendChild(btn);
    });
  }
  const status = document.getElementById('cs-pigment-status');
  if (status) status.textContent = GROUPS.map((_, i) => picked(i).name).join(' · ').toUpperCase();
}

apply();
