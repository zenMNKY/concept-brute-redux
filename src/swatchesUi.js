// Swatches window: a standalone floating panel with saved colour groups.
// - Import Adobe .aco (Color Swatch) and .ase (Swatch Exchange) files.
// - Groups can be collapsed, renamed, and reordered by dragging (touch/pen).
// - Clicking a swatch sets the active brush colour.
import { normalizeHex, rgbToHex } from './colorUtils.js';
import { prefsGet, prefsSet } from './nativePrefs.js';

const STORAGE_KEY = 'brute_swatches_v1';
const PREFS_KEY = 'swatches_state';

function uid() {
  return 'sg_' + Math.random().toString(36).slice(2, 9);
}

function clamp255(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function defaultState() {
  return {
    groups: [
      { id: uid(), name: 'GREYS', collapsed: false, colors: ['#000000', '#3f3f3f', '#7a7a7a', '#b5b5b5', '#e0e0e0', '#ffffff'] },
      { id: uid(), name: 'PRIMARIES', collapsed: false, colors: ['#e11d48', '#f59e0b', '#facc15', '#22c55e', '#06b6d4', '#2563eb', '#7c3aed'] },
    ],
    swatchSize: 'm', // 's' | 'm' | 'l'
    selected: null,  // { groupId, index } - cell targeted by the minus button
  };
}

// ----------------------------------------------------------------- parsers
function readAscii(dv, o, len) {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(dv.getUint8(o + i));
  return s;
}

function readUtf16BE(dv, o, charCount) {
  let s = '';
  for (let i = 0; i < charCount; i++) {
    const code = (dv.getUint8(o + i * 2) << 8) | dv.getUint8(o + i * 2 + 1);
    if (code) s += String.fromCharCode(code);
  }
  return s;
}

// Adobe Color (.aco)
export function parseAco(buffer) {
  const dv = new DataView(buffer);
  if (dv.byteLength < 4) return [];
  let o = 0;
  const version = dv.getUint16(o); o += 2;
  const count = dv.getUint16(o); o += 2;
  const colors = [];
  for (let i = 0; i < count && o + 10 <= dv.byteLength; i++) {
    const space = dv.getUint16(o);
    const r = dv.getUint16(o + 2);
    const g = dv.getUint16(o + 4);
    const b = dv.getUint16(o + 6);
    o += 10;
    // Space 0 == RGB. A leading (0,0,0) entry in v2 files is a name holder.
    if (space === 0 && !(r === 0 && g === 0 && b === 0 && colors.length === 0 && version === 2)) {
      colors.push(rgbToHex(clamp255(r / 257), clamp255(g / 257), clamp255(b / 257)));
    }
  }
  return colors;
}

// Adobe Swatch Exchange (.ase)
export function parseAse(buffer) {
  const dv = new DataView(buffer);
  if (dv.byteLength < 12 || readAscii(dv, 0, 4) !== 'ASEF') return [];
  let o = 4;
  o += 4; // version (major + minor)
  const blockCount = dv.getUint32(o); o += 4;

  const groups = [];
  let current = null;
  const ensure = (name) => {
    if (!current) { current = { name: name || 'ASE IMPORT', colors: [] }; groups.push(current); }
    return current;
  };

  for (let i = 0; i < blockCount && o + 6 <= dv.byteLength; i++) {
    const type = dv.getUint16(o);
    const len = dv.getUint32(o + 2);
    const payload = o + 6;
    const next = payload + len;
    try {
      if (type === 0xC001) {
        const nameLen = dv.getUint16(payload);
        const name = readUtf16BE(dv, payload + 2, nameLen);
        current = { name: name || `GROUP ${groups.length + 1}`, colors: [] };
        groups.push(current);
      } else if (type === 0x0001) {
        let p = payload;
        const nameLen = dv.getUint16(p);
        p += 2;
        p += nameLen * 2; // skip swatch name
        const model = readAscii(dv, p, 4); p += 4;
        let hex = null;
        if (model === 'RGB ') {
          const r = dv.getFloat32(p); const g = dv.getFloat32(p + 4); const b = dv.getFloat32(p + 8);
          hex = rgbToHex(clamp255(r * 255), clamp255(g * 255), clamp255(b * 255));
        } else if (model === 'Gray') {
          const v = dv.getFloat32(p) * 255;
          hex = rgbToHex(clamp255(v), clamp255(v), clamp255(v));
        }
        if (hex) ensure(current ? current.name : null).colors.push(hex);
      }
      // 0x0002 == group end (nothing to do)
    } catch (_) { /* skip malformed block */ }
    o = next;
  }
  return groups;
}

// ---------------------------------------------------------------- manager
export class SwatchesManager {
  constructor(app) {
    this.app = app;
    this.state = defaultState();
    this._dragId = null;
    this._bound = false;
  }

  load() {
    let loaded = false;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.groups) && parsed.groups.length) {
          this.state = parsed; loaded = true;
        }
      }
    } catch (_) {}
    if (!loaded) {
      // Try the Preferences mirror (survives reinstalls on Android).
      prefsGet(PREFS_KEY).then((v) => {
        if (!v) return;
        try {
          const parsed = JSON.parse(v);
          if (parsed && Array.isArray(parsed.groups) && parsed.groups.length) {
            this.state = parsed;
            this.save({ skipPrefs: true });
            this.render();
          }
        } catch (_) {}
      });
    }
    this._migrate();
  }

  _migrate() {
    if (this.state.swatchSize !== 's' && this.state.swatchSize !== 'm' && this.state.swatchSize !== 'l') {
      this.state.swatchSize = 'm';
    }
    if (this.state.selected === undefined) this.state.selected = null;
    if (!Array.isArray(this.state.groups) || !this.state.groups.length) this.state.groups = defaultState().groups;
  }

  save({ skipPrefs = false } = {}) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state)); } catch (_) {}
    if (!skipPrefs) { try { prefsSet(PREFS_KEY, JSON.stringify(this.state)); } catch (_) {} }
  }

  init() {
    if (this._bound) return;
    const panel = document.getElementById('panel-swatches');
    if (!panel) return;
    this._bound = true;
    this.load();

    if (this.app._makeDraggable && panel) {
      this.app._makeDraggable(panel, document.getElementById('handle-swatches'));
    }

    const gear = document.getElementById('btn-swatches-settings');
    const drawer = document.getElementById('swatches-settings');
    if (gear && drawer) {
      gear.onclick = (e) => { e.stopPropagation(); drawer.classList.toggle('hidden'); };
    }

    const bindImport = (btnId, inputId, parser) => {
      const btn = document.getElementById(btnId);
      const input = document.getElementById(inputId);
      if (btn && input) {
        btn.onclick = (e) => { e.stopPropagation(); input.value = ''; input.click(); };
        input.onchange = async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          try {
            const buffer = await file.arrayBuffer();
            this.importParsed(parser(buffer), file.name.replace(/\.[^.]+$/, ''));
          } catch (err) {
            console.warn('swatch import failed', err);
            this.app._status?.('SWATCHES IMPORT FAILED');
          }
        };
      }
    };
    bindImport('btn-swatches-import-aco', 'swatches-aco-file', parseAco);
    bindImport('btn-swatches-import-ase', 'swatches-ase-file', parseAse);

    const addGroup = document.getElementById('btn-swatches-new-group');
    if (addGroup) addGroup.onclick = (e) => {
      e.stopPropagation();
      this.state.groups.unshift({ id: uid(), name: `GROUP ${this.state.groups.length + 1}`, collapsed: false, colors: [] });
      this.save(); this.render();
    };

    const clearAll = document.getElementById('btn-swatches-clear');
    if (clearAll) clearAll.onclick = (e) => {
      e.stopPropagation();
      this.state.groups = [{ id: uid(), name: 'GROUP 1', collapsed: false, colors: [] }];
      this.state.selected = null;
      this.save(); this.render();
    };

    // Swatch size: three options (S = smaller, M = current, L = larger).
    document.querySelectorAll('#swatches-settings [data-swatch-size]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        this.state.swatchSize = b.dataset.swatchSize;
        this.save(); this.render(); this._syncSizeButtons();
      };
    });

    this._syncSizeButtons();
    this.render();
  }

  _syncSizeButtons() {
    const size = this.state.swatchSize || 'm';
    document.querySelectorAll('#swatches-settings [data-swatch-size]').forEach((b) => {
      b.classList.toggle('active-size', b.dataset.swatchSize === size);
    });
  }

  importParsed(result, fileName) {
    const groups = Array.isArray(result) && result.length && (typeof result[0] === 'string')
      ? [{ name: (fileName || 'IMPORT').toUpperCase().slice(0, 18), colors: result }]
      : (Array.isArray(result) ? result : []);
    const cleaned = groups
      .map((g) => ({ name: (g.name || 'IMPORT').toUpperCase().slice(0, 18), colors: (g.colors || []).map((c) => normalizeHex(c, '#000000')) }))
      .filter((g) => g.colors.length);
    if (!cleaned.length) { this.app._status?.('NO COLOURS FOUND IN FILE'); return; }
    cleaned.forEach((g) => this.state.groups.unshift({ id: uid(), name: g.name, collapsed: false, colors: g.colors }));
    this.save();
    this.render();
    this.app._status?.(`IMPORTED ${cleaned.reduce((n, g) => n + g.colors.length, 0)} SWATCHES`);
  }

  render() {
    const container = document.getElementById('swatches-groups');
    if (!container) return;
    container.innerHTML = '';
    const size = this.state.swatchSize || 'm';
    container.className = `panel-content swatches-size-${size}`;

    this.state.groups.forEach((group) => {
      const gEl = document.createElement('div');
      gEl.className = 'swatches-group' + (group.collapsed ? ' collapsed' : '');
      gEl.dataset.id = group.id;

      const head = document.createElement('div');
      head.className = 'swatches-group-head';

      // Drag handle (touch / pen reorder)
      const drag = document.createElement('button');
      drag.className = 'swatch-drag';
      drag.type = 'button';
      drag.title = 'Drag to reorder';
      drag.textContent = '⠿';
      drag.addEventListener('pointerdown', (e) => this._onDragStart(e, group.id));

      // Name: tap toggles collapse, double-tap renames, long-press = remove popup
      const nameEl = document.createElement('button');
      nameEl.className = 'swatches-group-name';
      nameEl.type = 'button';
      nameEl.title = 'Tap to collapse/expand · double-tap to rename · long-press to remove';
      nameEl.textContent = group.name;
      let tapTimer = null;
      let lpTimer = null;
      let lpFired = false;
      nameEl.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        lpFired = false;
        if (lpTimer) clearTimeout(lpTimer);
        lpTimer = setTimeout(() => {
          lpTimer = null;
          lpFired = true;
          this._showRemovePopup(group, nameEl);
        }, 500);
      });
      const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
      nameEl.addEventListener('pointerup', cancelLp);
      nameEl.addEventListener('pointerleave', cancelLp);
      nameEl.addEventListener('pointercancel', cancelLp);
      nameEl.onclick = (e) => {
        e.stopPropagation();
        if (lpFired) { lpFired = false; return; }
        if (tapTimer) {
          clearTimeout(tapTimer);
          tapTimer = null;
          this._renameGroup(group, nameEl);
          return;
        }
        tapTimer = setTimeout(() => {
          tapTimer = null;
          group.collapsed = !group.collapsed;
          this.save(); this.render();
        }, 240);
      };

      const count = document.createElement('span');
      count.className = 'swatches-group-count';
      count.textContent = String(group.colors.length);

      // Minus: removes the currently selected cell
      const minus = document.createElement('button');
      minus.className = 'swatch-gbtn';
      minus.type = 'button';
      minus.title = 'Remove selected swatch (tap a swatch to select it)';
      minus.textContent = '−';
      minus.onclick = (e) => {
        e.stopPropagation();
        const sel = this.state.selected;
        if (!sel) return;
        const g = this.state.groups.find((x) => x.id === sel.groupId);
        if (!g || g.colors[sel.index] === undefined) { this.state.selected = null; this.render(); return; }
        g.colors.splice(sel.index, 1);
        this.state.selected = null;
        this.save(); this.render();
      };

      // Plus: adds the current colour to this group
      const add = document.createElement('button');
      add.className = 'swatch-gbtn';
      add.type = 'button';
      add.title = 'Add current colour to group';
      add.textContent = '＋';
      add.onclick = (e) => {
        e.stopPropagation();
        const color = normalizeHex(this.app.engine?.brush?.color || '#000000', '#000000');
        if (!group.colors.includes(color)) group.colors.push(color);
        this.save(); this.render();
      };

      // Collapse toggle: boxed (#0071BD), sits where the old delete button was
      const collapseBox = document.createElement('button');
      collapseBox.className = 'swatch-gbtn swatch-collapse-box';
      collapseBox.type = 'button';
      collapseBox.title = group.collapsed ? 'Expand group' : 'Collapse group';
      collapseBox.textContent = group.collapsed ? '▸' : '▾';
      collapseBox.onclick = (e) => {
        e.stopPropagation();
        group.collapsed = !group.collapsed;
        this.save(); this.render();
      };

      head.append(drag, nameEl, count, minus, add, collapseBox);

      const grid = document.createElement('div');
      grid.className = 'swatches-grid';
      const sel = this.state.selected;
      group.colors.forEach((hex, idx) => {
        const sw = document.createElement('button');
        sw.className = 'swatch-cell';
        sw.type = 'button';
        sw.style.backgroundColor = hex;
        sw.title = hex + ' (tap to use · − removes the selected swatch)';
        if (sel && sel.groupId === group.id && sel.index === idx) sw.classList.add('selected-cell');
        sw.onclick = (e) => {
          e.stopPropagation();
          this.state.selected = { groupId: group.id, index: idx };
          this.app.setColor(hex, { detachedFromAnchor: true });
          this.save(); this.render();
        };
        grid.appendChild(sw);
      });
      if (!group.colors.length) {
        const empty = document.createElement('div');
        empty.className = 'swatches-empty';
        empty.textContent = 'empty — ＋ adds the current colour';
        grid.appendChild(empty);
      }

      gEl.append(head, grid);
      container.appendChild(gEl);
    });

    // Keep the Layers-window BG COLOR mirror in step with these groups.
    try { if (this.app.bgSwatches?._initialized) this.app.bgSwatches.render(); } catch (_) {}
  }

  _renameGroup(group, nameBtn) {
    const input = document.createElement('input');
    input.className = 'swatches-rename-input';
    input.type = 'text';
    input.value = group.name;
    input.maxLength = 18;
    nameBtn.replaceWith(input);
    input.focus();
    input.select();
    const commit = () => {
      const v = (input.value || '').trim().toUpperCase().slice(0, 18);
      group.name = v || group.name;
      this.save();
      this.render();
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  }

  _removeGroup(id) {
    this.state.groups = this.state.groups.filter((g) => g.id !== id);
    if (!this.state.groups.length) {
      this.state.groups.push({ id: uid(), name: 'GROUP 1', collapsed: false, colors: [] });
    }
    this.state.selected = null;
    this.save();
    this.render();
  }

  _showRemovePopup(group, anchor) {
    this._closeRemovePopup();
    const pop = document.createElement('div');
    pop.className = 'swatches-remove-popup';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatches-remove-btn';
    btn.textContent = 'REMOVE';
    btn.onclick = (e) => {
      e.stopPropagation();
      this._removeGroup(group.id);
      this._closeRemovePopup();
    };
    pop.appendChild(btn);
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = `${Math.round(r.left)}px`;
    pop.style.top = `${Math.round(r.bottom + 4)}px`;
    this._removePopupEl = pop;
    // Close when tapping anywhere else.
    setTimeout(() => {
      this._popupOutside = (ev) => {
        if (this._removePopupEl && this._removePopupEl.contains(ev.target)) return;
        this._closeRemovePopup();
      };
      window.addEventListener('pointerdown', this._popupOutside, true);
    }, 0);
  }

  _closeRemovePopup() {
    if (this._popupOutside) {
      window.removeEventListener('pointerdown', this._popupOutside, true);
      this._popupOutside = null;
    }
    if (this._removePopupEl) {
      this._removePopupEl.remove();
      this._removePopupEl = null;
    }
  }

  _onDragStart(e, id) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    this._dragId = id;

    const container = document.getElementById('swatches-groups');
    const el = container?.querySelector(`.swatches-group[data-id="${id}"]`);
    if (el) el.classList.add('dragging');

    const move = () => {};
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      this._onDragEnd(ev);
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  _onDragEnd(ev) {
    const container = document.getElementById('swatches-groups');
    if (!container || !this._dragId) return;
    const els = Array.from(container.querySelectorAll('.swatches-group'));
    let idx = 0;
    els.forEach((g) => {
      if (g.dataset.id === this._dragId) return;
      const r = g.getBoundingClientRect();
      if (ev.clientY > r.top + r.height / 2) idx++;
    });
    const cur = this.state.groups.findIndex((g) => g.id === this._dragId);
    if (cur >= 0) {
      const [item] = this.state.groups.splice(cur, 1);
      this.state.groups.splice(idx, 0, item);
      this.save();
      this.render();
    }
    this._dragId = null;
  }
}
