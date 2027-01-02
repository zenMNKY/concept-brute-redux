// The two UI accent colours, changeable in Settings under THEME.
import { pickColour } from './gradientEditor.js';
import { hexToRgb } from './colorUtils.js';

const KEY = 'brute_accents_v1';
const DEFAULTS = { red: '#F15B85', blue: '#0071BD' };
let custom = {};
try { custom = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) {}
const get = (name) => custom[name] || DEFAULTS[name];

// For canvas drawing: maps a default accent to the chosen one.
export const accent = (hex) => get(hex === DEFAULTS.red ? 'red' : 'blue');

function apply() {
  const root = document.documentElement;
  for (const name of Object.keys(DEFAULTS)) {
    if (!custom[name]) {
      root.style.removeProperty(`--accent-${name}`);
      root.style.removeProperty(`--accent-${name}-rgb`);
      continue;
    }
    const { r, g, b } = hexToRgb(custom[name]);
    root.style.setProperty(`--accent-${name}`, custom[name]);
    root.style.setProperty(`--accent-${name}-rgb`, `${r}, ${g}, ${b}`);
  }
  // Canvas curves redraw when the theme attribute is written.
  const theme = root.getAttribute('data-theme');
  if (theme !== null) root.setAttribute('data-theme', theme);
}

export function installAccents(app) {
  apply();
  const anchor = document.querySelector('input[name="brute-theme"]')?.closest('.settings-group');
  if (!anchor) return;
  const group = document.createElement('div');
  group.className = 'settings-group';
  group.innerHTML = '<label class="settings-label">ACCENT COLORS</label><div style="display:flex;gap:6px;margin-top:4px"></div>';
  const row = group.lastChild;
  const button = (text, onclick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini-btn';
    b.textContent = text;
    b.style.flex = '1';
    b.onclick = onclick;
    row.appendChild(b);
    return b;
  };
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(custom)); } catch (_) {}
    apply();
    paint();
  };
  const swatches = Object.keys(DEFAULTS).map((name) => [name, button(name.toUpperCase(), () => {
    pickColour(app, get(name), (hex) => { custom[name] = hex; save(); }, `${name.toUpperCase()} ACCENT`);
  })]);
  button('RESET', () => { custom = {}; save(); });
  function paint() {
    swatches.forEach(([name, b]) => { b.style.borderLeft = `14px solid ${get(name)}`; });
  }
  paint();
  anchor.after(group);
}
