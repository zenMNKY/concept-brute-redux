// BG COLOR window (opened from the Layers window): HSV gradient sliders in
// the same style as the regular colour sliders, above a one-to-one mirror
// of the regular Swatches panel groups (same groups, order, collapsed
// state and swatch size). Picking a colour sets the canvas background.
import { normalizeHex, hexToRgb, rgbToHsv, clamp } from './colorUtils.js';
import { getSliderDescriptors } from './paletteManager.js';

export class BgSwatchesUi {
  // ids lets another window (the gradient stop picker) run this same code.
  constructor(app, ids = { panel: 'panel-bg-swatches', sliders: 'bg-hsv-sliders', groups: 'bg-swatches-groups', preview: 'bg-swatch-preview' }) {
    this.app = app;
    this.ids = ids;
    this.hsv = { h: 0, s: 0, v: 100 };
    this._initialized = false;
    this._sliderRows = new Map(); // key -> {track, thumb, val, descKey}
  }

  init() {
    if (this._initialized) return;
    this._initialized = true;
    this._setupSliders();
    this._setupWindowEvents();
    this.render();
  }

  // Compatibility stubs: BG groups are no longer stored separately.
  load() {}
  save() {}

  _currentHex() {
    return normalizeHex(this.app.engine?.canvasBg || '#ffffff', '#ffffff');
  }

  _groups() {
    const groups = this.app?.swatches?.state?.groups;
    return Array.isArray(groups) ? groups : [];
  }

  _setupSliders() {
    const container = document.getElementById(this.ids.sliders);
    if (!container) return;
    container.innerHTML = '';
    this._sliderRows.clear();

    const descs = getSliderDescriptors('hsv', this._currentHex());
    descs.forEach((desc) => {
      const row = document.createElement('div');
      row.className = 'cs-bar-row';
      row.dataset.sliderKey = desc.key;

      const track = document.createElement('div');
      track.className = 'cs-bar-track';
      track.style.background = desc.grad;
      track.title = desc.label;

      const lbl = document.createElement('span');
      lbl.className = 'cs-bar-label';
      lbl.textContent = desc.label.replace('HSV · ', '');

      const val = document.createElement('span');
      val.className = 'cs-bar-val';
      val.textContent = desc.display;

      const thumb = document.createElement('div');
      thumb.className = 'cs-bar-thumb';
      thumb.style.left = `${clamp(((desc.value - desc.min) / (desc.max - desc.min || 1)) * 100, 0, 100)}%`;

      track.append(lbl, val, thumb);
      row.appendChild(track);
      container.appendChild(row);
      this._sliderRows.set(desc.key, { track, thumb, val, desc });

      const applyPointer = (e) => {
        const rect = track.getBoundingClientRect();
        const ratio = clamp((e.clientX - rect.left) / (rect.width || 1), 0, 1);
        const fresh = getSliderDescriptors('hsv', this._currentHex())
          .find((d) => d.key === desc.key) || desc;
        const nextHex = fresh.apply(fresh.min + ratio * (fresh.max - fresh.min));
        const rgb = hexToRgb(nextHex);
        this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
        this._applyColor(nextHex);
        this._updateBars(nextHex, desc.key, ratio);
      };

      track.onpointerdown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        try { track.setPointerCapture(e.pointerId); } catch (_) {}
        applyPointer(e);
        const onMove = (pe) => applyPointer(pe);
        const onUp = () => {
          track.removeEventListener('pointermove', onMove);
          track.removeEventListener('pointerup', onUp);
          track.removeEventListener('pointercancel', onUp);
          track.removeEventListener('lostpointercapture', onUp);
          // Rebuild gradients against the settled colour.
          this.syncFromEngine();
        };
        track.addEventListener('pointermove', onMove);
        track.addEventListener('pointerup', onUp);
        track.addEventListener('pointercancel', onUp);
        track.addEventListener('lostpointercapture', onUp);
      };
    });

    this.syncFromEngine();
  }

  _updateBars(hex, activeKey = null, activeRatio = null) {
    if (!this._sliderRows.size) return;
    const descs = getSliderDescriptors('hsv', normalizeHex(hex, '#ffffff'));
    descs.forEach((desc) => {
      const refs = this._sliderRows.get(desc.key);
      if (!refs) return;
      refs.desc = desc;
      refs.track.style.background = desc.grad;
      if (refs.val) refs.val.textContent = desc.display;
      const pct = (activeKey === desc.key && activeRatio !== null)
        ? activeRatio * 100
        : clamp(((desc.value - desc.min) / (desc.max - desc.min || 1)) * 100, 0, 100);
      refs.thumb.style.left = `${pct}%`;
    });
  }

  syncFromEngine() {
    const hex = this._currentHex();
    const rgb = hexToRgb(hex);
    this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    this._updateBars(hex);

    const preview = document.getElementById(this.ids.preview);
    if (preview) preview.style.backgroundColor = hex;

    // Keep the mirror in step if the Swatches panel changed underneath us.
    if (this._initialized) this.render();
  }

  _applyColor(hex) {
    if (!this.app.engine) return;
    this.app.engine.canvasBg = hex;
    this.app.engine.refreshGrid?.();

    const preview = document.getElementById(this.ids.preview);
    if (preview) preview.style.backgroundColor = hex;

    // Keep the Settings colour input in sync and persist (debounced).
    const settingsBg = document.getElementById('settings-bg-color');
    if (settingsBg) {
      settingsBg.value = hex;
      settingsBg.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  _setupWindowEvents() {
    const panel = document.getElementById(this.ids.panel);
    const closeBtn = panel.querySelector('.panel-close-btn');
    if (closeBtn) {
      closeBtn.onclick = () => panel.classList.add('hidden');
    }
    this.app._makeDraggable?.(panel, panel.querySelector('.panel-handle'));
  }

  render() {
    const container = document.getElementById(this.ids.groups);
    if (!container) return;
    container.innerHTML = '';
    const size = this.app?.swatches?.state?.swatchSize || 'm';
    container.className = `swatches-size-${size}`;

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

    // One-to-one mirror of the regular Swatches panel: same groups,
    // in the same order, with the same collapsed state.
    this._groups().forEach((group) => {
      const gEl = document.createElement('div');
      gEl.className = 'swatches-group' + (group.collapsed ? ' collapsed' : '');
      gEl.dataset.id = group.id;

      const head = document.createElement('div');
      head.className = 'swatches-group-head';
      head.style.justifyContent = 'space-between';

      const nameEl = document.createElement('span');
      nameEl.className = 'swatches-group-name';
      nameEl.style.cursor = 'default';
      nameEl.textContent = group.name;

      const count = document.createElement('span');
      count.className = 'swatches-group-count';
      count.textContent = String((group.colors || []).length);

      const collapseBox = document.createElement('button');
      collapseBox.className = 'swatch-gbtn swatch-collapse-box';
      collapseBox.type = 'button';
      collapseBox.textContent = group.collapsed ? '▸' : '▾';
      collapseBox.title = group.collapsed ? 'Expand group' : 'Collapse group';
      collapseBox.onclick = (e) => {
        e.stopPropagation();
        group.collapsed = !group.collapsed;
        // Persist + re-render through the Swatches manager so both panels
        // stay in step (its render re-renders this mirror too).
        this.app.swatches?.save?.();
        this.app.swatches?.render?.();
        this.render();
      };

      head.append(nameEl, count, collapseBox);

      const grid = document.createElement('div');
      grid.className = 'swatches-grid';
      (group.colors || []).forEach((hex) => {
        const sw = document.createElement('button');
        sw.className = 'swatch-cell';
        sw.type = 'button';
        sw.style.backgroundColor = hex;
        sw.title = hex;
        sw.onclick = (e) => {
          e.stopPropagation();
          this._applyColor(normalizeHex(hex, '#ffffff'));
          this.syncFromEngine();
        };
        grid.appendChild(sw);
      });
      if (!(group.colors || []).length) {
        const empty = document.createElement('div');
        empty.className = 'swatches-empty';
        empty.textContent = 'empty';
        grid.appendChild(empty);
      }

      gEl.append(head, grid);
      container.appendChild(gEl);
    });
  }
}
