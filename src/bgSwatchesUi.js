import { normalizeHex, rgbToHex, hexToRgb, rgbToHsv, hsvToRgb, clamp } from './colorUtils.js';

const STORAGE_KEY = 'brute_bg_swatches_v1';

function uid() {
  return 'bgsg_' + Math.random().toString(36).slice(2, 9);
}

function defaultState() {
  return {
    groups: [
      { id: uid(), name: 'BASIC', collapsed: false, colors: ['#ffffff', '#eeeeee', '#cccccc', '#999999', '#666666', '#333333', '#111111', '#000000'] },
      { id: uid(), name: 'TINTS', collapsed: false, colors: ['#f8fafc', '#f1f5f9', '#e2e8f0', '#cbd5e1', '#94a3b8', '#64748b', '#475569', '#334155'] },
      { id: uid(), name: 'WARM', collapsed: false, colors: ['#fff7ed', '#ffedd5', '#fed7aa', '#fdba74', '#fb923c', '#f97316', '#ea580c', '#c2410c'] },
    ]
  };
}

export class BgSwatchesUi {
  constructor(app) {
    this.app = app;
    this.state = defaultState();
    this.hsv = { h: 0, s: 0, v: 100 };
    this._initialized = false;
  }

  init() {
    if (this._initialized) return;
    this._initialized = true;

    this.load();
    this._setupSliders();
    this._setupWindowEvents();
    this.render();
  }

  load() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.groups) this.state.groups = parsed.groups;
      }
    } catch (e) {
      console.warn('Failed to load bg swatches', e);
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ groups: this.state.groups }));
    } catch (e) {
      console.error('Failed to save bg swatches', e);
    }
  }

  _setupSliders() {
    const hSlider = document.getElementById('bg-h-slider');
    const sSlider = document.getElementById('bg-s-slider');
    const vSlider = document.getElementById('bg-v-slider');
    
    const hVal = document.getElementById('bg-h-val');
    const sVal = document.getElementById('bg-s-val');
    const vVal = document.getElementById('bg-v-val');

    const updateFromSliders = () => {
      this.hsv.h = parseInt(hSlider.value);
      this.hsv.s = parseInt(sSlider.value);
      this.hsv.v = parseInt(vSlider.value);
      
      hVal.textContent = `${this.hsv.h}°`;
      sVal.textContent = `${this.hsv.s}%`;
      vVal.textContent = `${this.hsv.v}%`;

      const rgb = hsvToRgb(this.hsv.h, this.hsv.s, this.hsv.v);
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      this._applyColor(hex);
    };

    hSlider.oninput = updateFromSliders;
    sSlider.oninput = updateFromSliders;
    vSlider.oninput = updateFromSliders;

    // Sync sliders to current engine bg color initially
    this.syncFromEngine();
  }

  syncFromEngine() {
    const hex = this.app.engine?.canvasBg || '#ffffff';
    const rgb = hexToRgb(hex);
    this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    
    const hSlider = document.getElementById('bg-h-slider');
    const sSlider = document.getElementById('bg-s-slider');
    const vSlider = document.getElementById('bg-v-slider');
    
    if (hSlider) hSlider.value = Math.round(this.hsv.h);
    if (sSlider) sSlider.value = Math.round(this.hsv.s);
    if (vSlider) vSlider.value = Math.round(this.hsv.v);

    const hVal = document.getElementById('bg-h-val');
    const sVal = document.getElementById('bg-s-val');
    const vVal = document.getElementById('bg-v-val');
    if (hVal) hVal.textContent = `${Math.round(this.hsv.h)}°`;
    if (sVal) sVal.textContent = `${Math.round(this.hsv.s)}%`;
    if (vVal) vVal.textContent = `${Math.round(this.hsv.v)}%`;

    const preview = document.getElementById('bg-swatch-preview');
    if (preview) preview.style.backgroundColor = hex;
  }

  _applyColor(hex) {
    if (!this.app.engine) return;
    this.app.engine.canvasBg = hex;
    this.app.engine.refreshGrid?.();

    const preview = document.getElementById('bg-swatch-preview');
    if (preview) preview.style.backgroundColor = hex;

    // Keep the Settings colour input in sync and persist (debounced).
    const settingsBg = document.getElementById('settings-bg-color');
    if (settingsBg) {
      settingsBg.value = hex;
      settingsBg.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  _setupWindowEvents() {
    const panel = document.getElementById('panel-bg-swatches');
    const closeBtn = panel.querySelector('.panel-close-btn');
    if (closeBtn) {
      closeBtn.onclick = () => panel.classList.add('hidden');
    }
    this.app._makeDraggable?.(panel, document.getElementById('handle-bg-swatches'));
  }

  render() {
    const container = document.getElementById('bg-swatches-groups');
    if (!container) return;
    container.innerHTML = '';

    // "Selected Color" / "Set from Brush" logic
    const headerRow = document.createElement('div');
    headerRow.style.display = 'flex';
    headerRow.style.marginBottom = '8px';
    const btnBrush = document.createElement('button');
    btnBrush.className = 'brutal-btn';
    btnBrush.style.width = '100%';
    btnBrush.style.fontSize = '10px';
    btnBrush.style.fontWeight = '900';
    btnBrush.style.padding = '4px';
    btnBrush.textContent = 'FROM BRUSH COLOR';
    btnBrush.onclick = () => {
      const hex = normalizeHex(this.app.engine?.brush?.color || '#000000', '#000000');
      this._applyColor(hex);
      this.syncFromEngine();
    };
    headerRow.appendChild(btnBrush);
    container.appendChild(headerRow);

    this.state.groups.forEach((group) => {
      const gEl = document.createElement('div');
      gEl.className = 'swatches-group' + (group.collapsed ? ' collapsed' : '');

      const head = document.createElement('div');
      head.className = 'swatches-group-head';
      head.style.justifyContent = 'space-between';

      const nameEl = document.createElement('span');
      nameEl.className = 'swatches-group-name';
      nameEl.style.cursor = 'default';
      nameEl.textContent = group.name;

      const collapseBox = document.createElement('button');
      collapseBox.className = 'swatch-gbtn swatch-collapse-box';
      collapseBox.type = 'button';
      collapseBox.textContent = group.collapsed ? '▸' : '▾';
      collapseBox.onclick = (e) => {
        e.stopPropagation();
        group.collapsed = !group.collapsed;
        this.save();
        this.render();
      };

      head.append(nameEl, collapseBox);

      const grid = document.createElement('div');
      grid.className = 'swatches-grid';
      group.colors.forEach((hex) => {
        const sw = document.createElement('button');
        sw.className = 'swatch-cell';
        sw.type = 'button';
        sw.style.backgroundColor = hex;
        sw.onclick = (e) => {
          e.stopPropagation();
          this._applyColor(hex);
          this.syncFromEngine();
        };
        grid.appendChild(sw);
      });

      gEl.append(head, grid);
      container.appendChild(gEl);
    });
  }
}
