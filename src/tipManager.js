import { importKrita } from './kritaImport.js';
import { isColorTip, cutBackground } from './colorTip.js';
import { MyPaintBrushStore, buildMyPaintStamp, myPaintEngineParams, cloneMyPaintBrush, parseMyb, extractZipEntries, imageBytesToThumbDataURL } from './myPaintBrushes.js';
const TIP_SETTING_KEYS = [
  'paintHeight', 'oiliness', 'airbrush', 'spacing',
  'pressureEnabled', 'pressureOpacityInfluence', 'pressureSizeInfluence',
  'jitterSize', 'jitterAngle', 'jitterPos', 'jitterHue',
  'smudgeFlowBoost', '_smudgeCalibratedV2', 'smudgePickup', 'smudgeAlpha',
  'brushSharpen', 'wireDensity', 'wireRange', 'wireMinDist',
  'airWetness', 'airStreamFlow', 'airBloom', 'airEdge', 'airGranulation',
  'airBackrunEnabled', 'airBackrun', 'airGravityDrip', 'airWaterTension',
  'airTipPour', 'airFollowStroke', 'airTipAngle', 'airTipHardness',
  'airPressureFlow', 'airUseHeightmap', 'airHeightSource',
  'speedHeight', 'speedWater', 'fluidHeightShield',
  'sumiUseHeightmap', 'sumiHeightSource', 'sumiMaxWater', 'sumiPressureGate',
  'sumiQuality', 'sumiPauseWhilePainting', 'presetOverrides',
  'tipAngle', 'tipRound', 'pressureFlowInfluence', '_saved'
];

const TIP_MAX_HISTORY = 40;

// Regular brush-tip cells created on first launch. The palette is dynamic:
// Duplicate Brush appends more regular cells and the window scrolls.
const DEFAULT_TIP_TYPES = [
  'rect', 'circle', 'triangle', 'scatter', 'scratchy', 'hollow',
  'soft', 'diamond', 'star', 'stripes', 'hatch', 'speckle',
  'spots', 'burst', 'cloud'
];

export function buildTipCanvasFromSource(src, mode = 'auto') {
  if (!src) return null;
  const srcW = src.width || src.naturalWidth || src.videoWidth || 0;
  const srcH = src.height || src.naturalHeight || src.videoHeight || 0;
  if (srcW <= 0 || srcH <= 0) return null;

  const targetSize = 128;
  const fitScale = Math.min(targetSize / srcW, targetSize / srcH);
  const dstW = Math.max(1, Math.min(targetSize, Math.round(srcW * fitScale)));
  const dstH = Math.max(1, Math.min(targetSize, Math.round(srcH * fitScale)));
  const dstX = Math.floor((targetSize - dstW) / 2);
  const dstY = Math.floor((targetSize - dstH) / 2);

  // Progressive halving downscale so large sources (e.g., 2000x2000) sample cleanly into 128x128
  let current = src;
  let curW = srcW;
  let curH = srcH;
  while (curW > dstW * 2 || curH > dstH * 2) {
    const nextW = Math.max(dstW, Math.round(curW * 0.5));
    const nextH = Math.max(dstH, Math.round(curH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(current, 0, 0, curW, curH, 0, 0, nextW, nextH);
    current = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const out = document.createElement('canvas');
  out.width = targetSize;
  out.height = targetSize;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.clearRect(0, 0, targetSize, targetSize);
  outCtx.drawImage(current, 0, 0, curW, curH, dstX, dstY, dstW, dstH);

  if (mode === 'raw') return out;

  const imgData = outCtx.getImageData(0, 0, targetSize, targetSize);
  const data = imgData.data;

  if (mode === 'import' || mode === 'auto') {
    let transparentCount = 0;
    const innerTotal = dstW * dstH;
    for (let y = dstY; y < dstY + dstH; y++) {
      for (let x = dstX; x < dstX + dstW; x++) {
        const idx = (y * targetSize + x) * 4;
        if (data[idx + 3] < 245) transparentCount++;
      }
    }

    const useSourceAlpha = transparentCount > innerTotal * 0.02;
    // A colourful picture keeps its colours as a coloured stamp.
    outCtx.putImageData(imgData, 0, 0);
    if (isColorTip(out)) {
      if (!useSourceAlpha) {
        cutBackground(imgData);
        outCtx.putImageData(imgData, 0, 0);
      }
      out._colorCheck = null;
      return out;
    }
    out._colorCheck = null;
    let darkBg = false;
    if (!useSourceAlpha) {
      let edgeLumSum = 0;
      let edgeCount = 0;
      const sampleEdge = (px, py) => {
        const cx = Math.max(dstX, Math.min(dstX + dstW - 1, px));
        const cy = Math.max(dstY, Math.min(dstY + dstH - 1, py));
        const idx = (cy * targetSize + cx) * 4;
        edgeLumSum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        edgeCount++;
      };
      sampleEdge(dstX, dstY);
      sampleEdge(dstX + dstW - 1, dstY);
      sampleEdge(dstX, dstY + dstH - 1);
      sampleEdge(dstX + dstW - 1, dstY + dstH - 1);
      sampleEdge(dstX + Math.floor(dstW / 2), dstY);
      sampleEdge(dstX + Math.floor(dstW / 2), dstY + dstH - 1);
      sampleEdge(dstX, dstY + Math.floor(dstH / 2));
      sampleEdge(dstX + dstW - 1, dstY + Math.floor(dstH / 2));
      darkBg = edgeCount > 0 && (edgeLumSum / edgeCount) < 128;
    }

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a === 0) {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        continue;
      }
      if (useSourceAlpha) {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
      } else {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const strength = darkBg ? lum : (255 - lum);
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = Math.max(0, Math.min(255, Math.round((strength * a) / 255)));
      }
    }
    outCtx.putImageData(imgData, 0, 0);
  } else if (mode === 'snap') {
    for (let i = 0; i < data.length; i += 4) {
      const grayscale = (data[i] + data[i + 1] + data[i + 2]) / 3;
      const alpha = 255 - grayscale;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = Math.min(255, Math.round((alpha * data[i + 3]) / 255));
    }
    outCtx.putImageData(imgData, 0, 0);
  }

  return out;
}

export class TipManager {
  constructor(container, onTipChange, storage = null, options = {}) {
    this.container = container;
    this.onTipChange = onTipChange;
    this.storage = storage;
    this.onGeneratedSlotRegenerated = options?.onGeneratedSlotRegenerated || null;
    this.onTipDuplicated = options?.onTipDuplicated || null;
    this.onTipDeleted = options?.onTipDeleted || null;
    this.onTipImported = options?.onTipImported || null;
    this.onMyPaintBrushSelected = options?.onMyPaintBrushSelected || null;
    this.onStatus = options?.onStatus || null;
    this.getToolValues = options?.getToolValues || null;
    this.applyToolValues = options?.applyToolValues || null;
    this.myPaintStore = new MyPaintBrushStore();
    this._mpCollapsedGroups = new Set();
    this._mpGroupOrder = [];
    try {
      const savedOrder = JSON.parse(localStorage.getItem('brute_mypaint_group_order') || '[]');
      if (Array.isArray(savedOrder)) this._mpGroupOrder = savedOrder.map(String);
    } catch (_) {}
    try {
      const savedCollapsed = JSON.parse(localStorage.getItem('brute_mypaint_collapsed_groups') || '[]');
      if (Array.isArray(savedCollapsed)) savedCollapsed.forEach((g) => this._mpCollapsedGroups.add(String(g)));
    } catch (_) {}
    this.brushTab = this.myPaintStore.tab || 'regular';
    this.activeMyPaintIndex = this.myPaintStore.activeIndex;
    this.activeBrushKind = 'regular'; // 'regular' | 'mypaint'
    this.tips = [];
    this.defaults = [];
    this.generatedTips = [];
    this.activeBankIndex = 0;
    this.activeGeneratedIndex = -1;
    this.selectedTipCanvas = null;
    this.editorCanvas = document.getElementById('tip-editor-canvas');
    this.editorCtx = this.editorCanvas.getContext('2d');
    this.isEraser = false;
    this.shouldDeferSave = null;
    this._saveTimer = null;
    this._saveIdleId = null;
    this._storageDirty = false;
    this._lastSavedBankIdx = null;
    this._lastSavedGenIdx = null;
    this._lastSavedTipCount = null;
    this._lastDrawnEditorCanvas = null;
    this._isPanelHovered = false;
    this._isDrawingEditor = false;
    this._preStrokeSnapshot = null;
    this._isUiReady = false;

    this.ready = this.init();
  }

  _cloneTipCanvas(srcCanvas) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    if (srcCanvas) {
      c.getContext('2d').drawImage(srcCanvas, 0, 0, 128, 128);
    }
    c._tipVersion = ((this.selectedTipCanvas && this.selectedTipCanvas._tipVersion) || 0) + 1;
    return c;
  }

  _ensureTipHistory(tip) {
    if (!tip) return;
    if (!Array.isArray(tip._undoStack)) tip._undoStack = [];
    if (!Array.isArray(tip._redoStack)) tip._redoStack = [];
  }

  _pushTipHistorySnapshot(tip, snapshotCanvas) {
    if (!tip || !snapshotCanvas) return;
    this._ensureTipHistory(tip);
    tip._undoStack.push(this._cloneTipCanvas(snapshotCanvas));
    if (tip._undoStack.length > TIP_MAX_HISTORY) {
      tip._undoStack.shift();
    }
    tip._redoStack.length = 0;
  }

  _applyTipHistoryCanvas(tip, canvas) {
    if (!tip || !canvas) return;
    const nextCanvas = this._cloneTipCanvas(canvas);
    tip.canvas = nextCanvas;
    tip._cachedBlob = null;
    tip._bitmapDirty = true;
    this.selectedTipCanvas = nextCanvas;
    if (this.editorCtx) {
      this.editorCtx.save();
      this.editorCtx.globalCompositeOperation = 'source-over';
      this.editorCtx.clearRect(0, 0, 128, 128);
      this.editorCtx.drawImage(nextCanvas, 0, 0);
      this.editorCtx.restore();
    }
    this._lastDrawnEditorCanvas = nextCanvas;
    this._renderPalette(true);
    this._updateActiveTip();
    this._scheduleSaveToStorage();
  }

  isPanelHovered() {
    const panel = document.getElementById('panel-brush-tips');
    return Boolean(this._isPanelHovered || this._isDrawingEditor || (panel && panel.matches(':hover')));
  }

  isDrawingEditor() {
    return Boolean(this._isDrawingEditor);
  }

  undoEditor() {
    if (this._isDrawingEditor) return false;
    const target = this.getActiveTip();
    if (!target) return false;
    this._ensureTipHistory(target);
    if (target._undoStack.length === 0) return false;
    const prevCanvas = target._undoStack.pop();
    target._redoStack.push(this._cloneTipCanvas(target.canvas || this.editorCanvas));
    if (target._redoStack.length > TIP_MAX_HISTORY) {
      target._redoStack.shift();
    }
    this._applyTipHistoryCanvas(target, prevCanvas);
    return true;
  }

  redoEditor() {
    if (this._isDrawingEditor) return false;
    const target = this.getActiveTip();
    if (!target) return false;
    this._ensureTipHistory(target);
    if (target._redoStack.length === 0) return false;
    const nextCanvas = target._redoStack.pop();
    target._undoStack.push(this._cloneTipCanvas(target.canvas || this.editorCanvas));
    if (target._undoStack.length > TIP_MAX_HISTORY) {
      target._undoStack.shift();
    }
    this._applyTipHistoryCanvas(target, nextCanvas);
    return true;
  }

  _applyDefaultAdvancedSettings(t, saved = {}) {
    t.paintHeight = saved.paintHeight || 0;
    t.oiliness = saved.oiliness ?? 0.5;
    t.airbrush = saved.airbrush || 0;

    t.spacing = saved.spacing ?? 0.05;
    t.pressureEnabled = saved.pressureEnabled ?? true;
    t.pressureOpacityInfluence = saved.pressureOpacityInfluence ?? 1.0;
    t.pressureSizeInfluence = saved.pressureSizeInfluence ?? 1.0;
    t.pressureFlowInfluence = saved.pressureFlowInfluence ?? 0;
    t.tipAngle = saved.tipAngle ?? 0;
    t.tipRound = saved.tipRound ?? 1;
    t._saved = saved._saved;
    t.jitterSize = saved.jitterSize ?? 0;
    t.jitterAngle = saved.jitterAngle ?? 0;
    t.jitterPos = saved.jitterPos ?? 0;
    t.jitterHue = saved.jitterHue ?? 0;
    const rawSmudgeBoost = (saved.smudgeFlowBoost === 10.0 && !saved._smudgeCalibratedV2)
      ? 1.0
      : (saved.smudgeFlowBoost ?? 1.0);
    t.smudgeFlowBoost = rawSmudgeBoost;
    t._smudgeCalibratedV2 = true;
    t.smudgePickup = saved.smudgePickup ?? 2.0;
    t.smudgeAlpha = saved.smudgeAlpha ?? true;
    t.brushSharpen = saved.brushSharpen ?? 0.0;
    t.wireDensity = saved.wireDensity ?? 30;
    t.wireRange = saved.wireRange ?? 4.0;
    t.wireMinDist = saved.wireMinDist ?? 0.5;
    t.airWetness = saved.airWetness ?? 100;
    t.airStreamFlow = saved.airStreamFlow ?? 100;
    t.airBloom = saved.airBloom ?? 50;
    t.airEdge = saved.airEdge ?? 30;
    t.airGranulation = saved.airGranulation ?? 30;
    t.airBackrunEnabled = saved.airBackrunEnabled ?? false;
    t.airBackrun = saved.airBackrun ?? 55;
    t.airGravityDrip = saved.airGravityDrip ?? 0;
    t.airWaterTension = saved.airWaterTension ?? 55;
    t.airTipPour = saved.airTipPour ?? 100;
    t.airFollowStroke = saved.airFollowStroke ?? false;
    t.airTipAngle = saved.airTipAngle ?? 0;
    t.airTipHardness = saved.airTipHardness ?? 55;
    t.airPressureFlow = saved.airPressureFlow ?? 35;
    t.airUseHeightmap = saved.airUseHeightmap ?? false;
    t.airHeightSource = saved.airHeightSource || 'surface';
    t.speedHeight = saved.speedHeight ?? 0;
    t.speedWater = saved.speedWater ?? 0;
    t.fluidHeightShield = saved.fluidHeightShield ?? 65;
    t.sumiUseHeightmap = saved.sumiUseHeightmap ?? false;
    t.sumiHeightSource = saved.sumiHeightSource || 'surface';
    t.sumiMaxWater = saved.sumiMaxWater ?? 100;
    t.sumiPressureGate = saved.sumiPressureGate ?? 20;
    t.sumiQuality = saved.sumiQuality ?? 2;
    t.sumiPauseWhilePainting = !!saved.sumiPauseWhilePainting;
    t.presetOverrides = (saved.presetOverrides && typeof saved.presetOverrides === 'object')
      ? { ...saved.presetOverrides }
      : null;
  }

  _extractTipSettings(t) {
    const out = {};
    for (let i = 0; i < TIP_SETTING_KEYS.length; i++) {
      const k = TIP_SETTING_KEYS[i];
      if (t[k] !== undefined) out[k] = t[k];
    }
    return out;
  }

  async _decodeSourceToCanvas(srcOrBlob) {
    if (!srcOrBlob) return null;
    if (srcOrBlob instanceof Blob) {
      if (typeof createImageBitmap === 'function') {
        try {
          const bmp = await createImageBitmap(srcOrBlob);
          const c = document.createElement('canvas');
          c.width = 128; c.height = 128;
          c.getContext('2d').drawImage(bmp, 0, 0, 128, 128);
          if (bmp.close) bmp.close();
          return c;
        } catch (_) {}
      }
      const objUrl = URL.createObjectURL(srcOrBlob);
      try {
        return await this._decodeUrlToCanvas(objUrl);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }
    if (typeof srcOrBlob === 'string') {
      return this._decodeUrlToCanvas(srcOrBlob);
    }
    return null;
  }

  _decodeUrlToCanvas(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const timer = setTimeout(() => {
        img.src = '';
        reject(new Error('Tip load timeout'));
      }, 600);
      img.onload = () => {
        clearTimeout(timer);
        const c = document.createElement('canvas');
        c.width = 128; c.height = 128;
        c.getContext('2d').drawImage(img, 0, 0, 128, 128);
        resolve(c);
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Tip load error'));
      };
      img.src = url;
    });
  }

  _canvasToBlob(canvas) {
    if (!canvas) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        canvas.toBlob((blob) => resolve(blob || null), 'image/png');
      } catch (_) {
        resolve(null);
      }
    });
  }

  _growDefaultTipsTo(targetCount) {
    const limit = Math.max(0, Math.floor(Number(targetCount) || 0));
    while (this.tips.length < limit) {
      const idx = this.tips.length;
      const rawType = DEFAULT_TIP_TYPES[idx % DEFAULT_TIP_TYPES.length] || 'circle';
      const canvas = this._createShape(rawType);
      const t = { canvas, _cachedBlob: null, _bitmapDirty: false, _settingsDirty: false };
      this._applyDefaultAdvancedSettings(t);
      this.tips.push(t);
      const backup = document.createElement('canvas');
      backup.width = 128; backup.height = 128;
      backup.getContext('2d').drawImage(canvas, 0, 0);
      this.defaults.push(backup);
    }
  }

  async init() {
    await this._createDefaultTips();

    if (this.storage) {
      await this.storage.ensureReady();
      const [slotsMap, savedIndices] = await Promise.all([
        this.storage.loadAllTipSlots(),
        this.storage.loadUiState('tip_indices')
      ]);
      const slots = (slotsMap && typeof slotsMap === 'object') ? slotsMap : {};
      let maxMainIdx = -1;
      Object.keys(slots).forEach((key) => {
        const m = /^main_(\d+)$/.exec(key);
        if (m) maxMainIdx = Math.max(maxMainIdx, parseInt(m[1], 10));
      });
      const savedCount = (savedIndices && typeof savedIndices === 'object' && Number.isFinite(Number(savedIndices.count)))
        ? Math.floor(Number(savedIndices.count))
        : 0;
      // A saved count is authoritative: defaults beyond it were deleted.
      if (savedCount > 0 && savedCount < this.tips.length) {
        this.tips.length = savedCount;
        this.defaults.length = Math.min(this.defaults.length, savedCount);
      }
      const targetCount = Math.min(2000, savedCount > 0 ? savedCount : Math.max(this.tips.length, maxMainIdx + 1));
      if (targetCount > this.tips.length) this._growDefaultTipsTo(targetCount);

      const hasIdbSlots = Object.keys(slots).length > 0;
      if (hasIdbSlots) {
        const decodeJobs = [];
        for (let i = 0; i < this.tips.length; i++) {
          const rec = slots[`main_${i}`];
          if (!rec) continue;
          const idx = i;
          if (rec.settings) this._applyDefaultAdvancedSettings(this.tips[idx], rec.settings);
          if (rec.blob instanceof Blob && rec.blob.size >= 16) {
            this.tips[idx]._cachedBlob = rec.blob;
            decodeJobs.push(this._decodeSourceToCanvas(rec.blob).then((c) => {
              if (c) this.tips[idx].canvas = c;
            }).catch(() => {}));
          }
        }
        if (decodeJobs.length > 0) await Promise.all(decodeJobs);

        if (savedIndices && typeof savedIndices === 'object') {
          if (typeof savedIndices.bankIdx === 'number') this.activeBankIndex = savedIndices.bankIdx;
        }
      } else {
        // One-time migration from legacy monolithic localStorage base64 JSON strings
        let savedMain = null;
        try {
          const raw = localStorage.getItem('brushTips');
          if (raw) savedMain = JSON.parse(raw);
        } catch (e) {}

        if (savedMain && Array.isArray(savedMain)) {
          if (savedMain.length > this.tips.length) this._growDefaultTipsTo(savedMain.length);
          const mainPromises = [];
          for (let i = 0; i < savedMain.length && i < this.tips.length; i++) {
            if (savedMain[i]) {
              const idx = i;
              const tipData = (typeof savedMain[i] === 'string') ? { src: savedMain[i] } : savedMain[i];
              this._applyDefaultAdvancedSettings(this.tips[idx], tipData);
              if (tipData.src) {
                mainPromises.push((async () => {
                  try {
                    const res = await fetch(tipData.src);
                    const blob = await res.blob();
                    const c = await this._decodeSourceToCanvas(blob);
                    if (c) {
                      this.tips[idx].canvas = c;
                      this.tips[idx]._cachedBlob = blob;
                      await this.storage.saveTipSlot(`main_${idx}`, {
                        blob,
                        settings: this._extractTipSettings(this.tips[idx]),
                        updatedAt: Date.now()
                      });
                    }
                  } catch (err) {
                    console.warn(`Failed migrating main tip ${idx}:`, err);
                  }
                })());
              }
            }
          }
          await Promise.all(mainPromises);
        }

        const savedBankIdx = localStorage.getItem('activeTipBankIndex');
        if (savedBankIdx !== null) this.activeBankIndex = parseInt(savedBankIdx, 10);

        // Remove oversized legacy localStorage blobs so main thread never touches them again
        try {
          localStorage.removeItem('brushTips');
          localStorage.removeItem('brushTips_generated');
          localStorage.removeItem('activeTipBankIndex');
          localStorage.removeItem('activeTipGenIndex');
        } catch (_) {}
      }
    }

    // Duplicated slots (beyond the built-in defaults) use their saved texture
    // as their reset baseline after a restart.
    for (let i = DEFAULT_TIP_TYPES.length; i < this.tips.length; i++) {
      const cv = this.tips[i]?.canvas;
      if (!cv) continue;
      const backup = document.createElement('canvas');
      backup.width = 128; backup.height = 128;
      backup.getContext('2d').drawImage(cv, 0, 0, 128, 128);
      this.defaults[i] = backup;
    }

    // Normalize the active cell. Procedural generated slots are retired, so the
    // palette is purely regular brush cells (indices into this.tips).
    let safeBank = Number.isFinite(Number(this.activeBankIndex)) ? Math.floor(Number(this.activeBankIndex)) : 0;
    if (safeBank < 0 || safeBank >= this.tips.length) safeBank = 0;
    this.activeBankIndex = safeBank;
    this.activeGeneratedIndex = -1;

    for (let i = 0; i < this.tips.length; i++) {
      if (!this.tips[i].canvas) {
        const fallback = this.defaults[i] || this._createShape('circle');
        this.tips[i].canvas = this._cloneTipCanvas(fallback);
      }
    }

    this._setupUI();
    this.selectedTipCanvas = this.tips[safeBank].canvas;
    this.editorCtx.clearRect(0, 0, 128, 128);
    this.editorCtx.drawImage(this.selectedTipCanvas, 0, 0);
    this._lastDrawnEditorCanvas = this.selectedTipCanvas;
    this._isUiReady = true;
    this._renderPalette();
    this._saveActiveIndices();
    if (this.brushTab === 'mypaint' && this.activeMyPaintIndex >= 0 && this.myPaintStore.brushes[this.activeMyPaintIndex]) {
      this.selectMyPaintBrush(this.activeMyPaintIndex, { restore: true });
    } else {
      this._updateActiveTip();
    }
  }

  _syncTabButtons() {
    const regBtn = document.getElementById('tab-regular-tips');
    const myBtn = document.getElementById('tab-mypaint-tips');
    if (regBtn) regBtn.classList.toggle('active-btn', this.brushTab !== 'mypaint');
    if (myBtn) myBtn.classList.toggle('active-btn', this.brushTab === 'mypaint');
    const engineLine = document.getElementById('mypaint-engine-line');
    if (engineLine) engineLine.style.display = this.brushTab === 'mypaint' ? 'block' : 'none';
    // Impasto / Oiliness / Airbrush are regular-brush physics: disable and
    // grey out while on the MyPaint tab or a MyPaint brush is active.
    const mpActive = this.brushTab === 'mypaint' || this.activeBrushKind === 'mypaint';
    const panel = document.getElementById('panel-brush-tips');
    if (panel) panel.classList.toggle('mypaint-active', mpActive);
    ['brush-height', 'brush-oiliness', 'brush-airbrush'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = mpActive;
    });
  }

  _saveMyPaintCollapsedGroups() {
    try {
      localStorage.setItem('brute_mypaint_collapsed_groups', JSON.stringify(Array.from(this._mpCollapsedGroups)));
    } catch (_) {}
  }

  setBrushTab(tab) {
    this.brushTab = tab === 'mypaint' ? 'mypaint' : 'regular';
    this.myPaintStore.tab = this.brushTab;
    this.myPaintStore.save();
    this._syncTabButtons();
    if (this.brushTab === 'mypaint') {
      if (this.activeMyPaintIndex >= 0 && this.myPaintStore.brushes[this.activeMyPaintIndex]) {
        this.selectMyPaintBrush(this.activeMyPaintIndex, { restore: true });
        return;
      }
      this._renderPalette(true);
      return;
    }
    this.activeBrushKind = 'regular';
    const idx = (this.activeBankIndex >= 0 && this.tips[this.activeBankIndex]) ? this.activeBankIndex : 0;
    this.selectMainTip(idx);
    this.refreshTip(true);
    this._renderPalette(true);
  }

  getActiveMyPaintBrush() {
    return this.myPaintStore.brushes[this.activeMyPaintIndex] || null;
  }

  selectMyPaintBrush(idx, opts = {}) {
    const brush = this.myPaintStore.brushes[idx];
    if (!brush) return false;
    this.activeMyPaintIndex = idx;
    this.myPaintStore.activeIndex = idx;
    this.myPaintStore.save();
    this.brushTab = 'mypaint';
    this.myPaintStore.tab = 'mypaint';
    this.activeBrushKind = 'mypaint';
    if (!brush._stamp) brush._stamp = buildMyPaintStamp(brush);
    this.selectedTipCanvas = brush._stamp;
    if (this.editorCtx && brush._stamp) {
      this.editorCtx.save();
      this.editorCtx.globalCompositeOperation = 'source-over';
      this.editorCtx.clearRect(0, 0, 128, 128);
      this.editorCtx.drawImage(brush._stamp, 0, 0);
      this.editorCtx.restore();
      this._lastDrawnEditorCanvas = brush._stamp;
    }
    this._renderPalette(false);
    if (typeof this.onMyPaintBrushSelected === 'function') {
      this.onMyPaintBrushSelected(brush, brush._stamp, myPaintEngineParams(brush), { fromSelect: !opts.restore });
    }
    return true;
  }

  applyActiveMyPaintBrush() {
    const brush = this.getActiveMyPaintBrush();
    if (!brush || this.activeBrushKind !== 'mypaint') return false;
    delete brush._stamp;
    brush._stamp = buildMyPaintStamp(brush);
    this.selectedTipCanvas = brush._stamp;
    if (this.editorCtx) {
      this.editorCtx.save();
      this.editorCtx.globalCompositeOperation = 'source-over';
      this.editorCtx.clearRect(0, 0, 128, 128);
      this.editorCtx.drawImage(brush._stamp, 0, 0);
      this.editorCtx.restore();
      this._lastDrawnEditorCanvas = brush._stamp;
    }
    this._renderPalette(true);
    if (typeof this.onMyPaintBrushSelected === 'function') {
      this.onMyPaintBrushSelected(brush, brush._stamp, myPaintEngineParams(brush), {});
    }
    return true;
  }

  appendMyPaintBrush(brush) {
    if (!brush || !brush.settings) return false;
    this.myPaintStore.brushes.push(brush);
    const newIdx = this.myPaintStore.brushes.length - 1;
    this.myPaintStore.save();
    this.selectMyPaintBrush(newIdx);
    this._renderPalette(true);
    const grid = document.getElementById('tip-main-slots');
    const lastSlot = grid && grid.lastElementChild;
    if (lastSlot && typeof lastSlot.scrollIntoView === 'function') {
      lastSlot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return true;
  }

  duplicateActiveMyPaintBrush() {
    const src = this.getActiveMyPaintBrush();
    if (!src) return false;
    const copy = cloneMyPaintBrush(src);
    copy.name = `${(src.name || 'MYPAINT BRUSH')} COPY`.slice(0, 24);
    return this.appendMyPaintBrush(copy);
  }

  deleteActiveMyPaintBrush() {
    if (this.myPaintStore.brushes.length <= 1) return false;
    let idx = this.activeMyPaintIndex;
    if (!this.myPaintStore.brushes[idx]) idx = 0;
    this.myPaintStore.brushes.splice(idx, 1);
    const nextIdx = Math.min(idx, this.myPaintStore.brushes.length - 1);
    this.myPaintStore.activeIndex = nextIdx;
    this.myPaintStore.save();
    this.selectMyPaintBrush(nextIdx, { restore: true });
    this._renderPalette(true);
    return true;
  }

  _startMyPaintGroupDrag(e, groupName, section) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const onMove = (ev) => {
      section.style.transform = `translateY(${ev.clientY - startY}px)`;
      section.style.opacity = '0.75';
      section.style.position = 'relative';
      section.style.zIndex = '5';
    };
    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      section.style.transform = '';
      section.style.opacity = '';
      section.style.zIndex = '';
      const sections = Array.from(document.querySelectorAll('#tip-main-slots .mypaint-group-section'));
      const names = sections.map((sec) => sec.dataset.group);
      const cur = names.indexOf(groupName);
      if (cur < 0) return;
      let insertAt = 0;
      sections.forEach((sec, i) => {
        if (i === cur) return;
        const r = sec.getBoundingClientRect();
        if (ev.clientY > r.top + r.height / 2) insertAt++;
      });
      names.splice(cur, 1);
      names.splice(insertAt, 0, groupName);
      this._mpGroupOrder = names;
      try { localStorage.setItem('brute_mypaint_group_order', JSON.stringify(names)); } catch (_) {}
      this._renderMyPaintPalette(true);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  // S button: remember the current settings as this brush's reset point.
  // 2nd-toolbar values (size/opacity/flow) are session-only: they are
  // deliberately NOT stored with the brush.
  saveActiveBrush() {
    if (this.activeBrushKind === 'mypaint') {
      const brush = this.getActiveMyPaintBrush();
      if (!brush) return;
      brush.saved = JSON.parse(JSON.stringify(brush.settings));
      brush.savedKrita = brush.krita ? JSON.parse(JSON.stringify(brush.krita)) : null;
      brush.savedGradient = brush.gradient ? JSON.parse(JSON.stringify(brush.gradient)) : null;
      this.myPaintStore.save();
      this.onStatus?.(`SAVED: ${brush.name}`);
      return;
    }
    const tip = this.getActiveTip();
    if (!tip?.canvas) return;
    const settings = this._extractTipSettings(tip);
    delete settings._saved;
    tip._saved = { png: tip.canvas.toDataURL('image/png'), settings, tool: null };
    tip._settingsDirty = true;
    this._scheduleSaveToStorage();
    this.onStatus?.('BRUSH SAVED');
  }

  async _restoreSavedTip() {
    const tip = this.getActiveTip();
    const saved = tip?._saved;
    if (!saved) return false;
    const img = new Image();
    img.src = saved.png;
    try { await img.decode(); } catch (_) { return false; }
    this._pushTipHistorySnapshot(tip, tip.canvas || this.editorCanvas);
    this._applyDefaultAdvancedSettings(tip, { ...saved.settings, _saved: saved });
    tip._settingsDirty = true;
    this.editorCtx.save();
    this.editorCtx.globalCompositeOperation = 'source-over';
    this.editorCtx.clearRect(0, 0, 128, 128);
    this.editorCtx.drawImage(img, 0, 0, 128, 128);
    this.editorCtx.restore();
    this._updateFromEditor();
    if (saved.tool) this.applyToolValues?.(saved.tool);
    this.onStatus?.('BRUSH RESET');
    return true;
  }

  resetMyPaintBrush() {
    const brush = this.getActiveMyPaintBrush();
    if (!brush) return;
    if (brush.saved) brush.settings = JSON.parse(JSON.stringify(brush.saved));
    // Never saved: leave the gradient as it is rather than wiping it.
    if (brush.savedGradient !== undefined) brush.gradient = brush.savedGradient ? JSON.parse(JSON.stringify(brush.savedGradient)) : undefined;
    if (brush.savedKrita) brush.krita = JSON.parse(JSON.stringify(brush.savedKrita));
    delete brush._stamp;
    delete brush._live;
    this.selectMyPaintBrush(this.activeMyPaintIndex);
    this._renderMyPaintPalette(true);
    this.onStatus?.(`RESET: ${brush.name}`);
  }

  _renderMyPaintPalette(forceRedraw = false) {
    this._syncTabButtons();
    const grid = document.getElementById('tip-main-slots');
    if (!grid) return;
    const brushes = this.myPaintStore.brushes;

    // Group brushes by their brush group (from the .myb "group" field or
    // the ZIP folder they were imported from), in first-appearance order.
    // Groups are derived from the brush list, so a group whose last brush
    // is deleted disappears automatically, header included.
    const groups = new Map();
    brushes.forEach((brush, idx) => {
      const g = brush.group || 'DEFAULT';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push({ brush, idx });
    });

    const orderedGroupNames = [
      ...this._mpGroupOrder.filter((g) => groups.has(g)),
      ...Array.from(groups.keys()).filter((g) => !this._mpGroupOrder.includes(g))
    ];
    const sig = [
      brushes.map((b) => `${b.group || 'DEFAULT'}:${b.thumbnail ? 1 : 0}`).join('|'),
      Array.from(this._mpCollapsedGroups).sort().join(','),
      orderedGroupNames.join(',')
    ].join('::');

    if (grid.dataset.paletteKind === 'mypaint' && grid.dataset.mpSig === sig) {
      // Structure unchanged: only refresh active states / stamp thumbs.
      grid.querySelectorAll('.tip-swatch[data-idx]').forEach((slot) => {
        const i = parseInt(slot.dataset.idx, 10);
        const brush = brushes[i];
        if (!brush) return;
        slot.classList.toggle('active-swatch', this.activeMyPaintIndex === i);
        if (!brush._stamp) brush._stamp = buildMyPaintStamp(brush);
        const img = slot.querySelector('img');
        if (img && brush.thumbnail && img.getAttribute('src') !== brush.thumbnail) img.src = brush.thumbnail;
        const cv = slot.querySelector('canvas');
        if (cv && (forceRedraw || slot._drawnCanvas !== brush._stamp)) {
          const tctx = cv.getContext('2d');
          tctx.clearRect(0, 0, 64, 64);
          tctx.drawImage(brush._stamp, 0, 0, 64, 64);
          slot._drawnCanvas = brush._stamp;
        }
      });
      return;
    }

    grid.dataset.paletteKind = 'mypaint';
    grid.dataset.mpSig = sig;
    grid.classList.remove('tip-grid');
    grid.innerHTML = '';

    orderedGroupNames.forEach((groupName) => {
      const items = groups.get(groupName);
      const collapsed = this._mpCollapsedGroups.has(groupName);
      const section = document.createElement('div');
      section.className = 'surface-picker-group mypaint-group-section';
      section.dataset.group = groupName;

      const headWrap = document.createElement('div');
      headWrap.className = 'mypaint-group-head';
      const dragBtn = document.createElement('button');
      dragBtn.type = 'button';
      dragBtn.className = 'mini-btn mypaint-group-drag';
      dragBtn.title = 'Drag to reorder group';
      dragBtn.textContent = '⠿';
      dragBtn.addEventListener('pointerdown', (e) => this._startMyPaintGroupDrag(e, groupName, section));
      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'surface-group-toggle mypaint-group-toggle';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = groupName;
      nameSpan.title = 'Double-tap to rename';
      const arrowSpan = document.createElement('span');
      arrowSpan.className = 'surface-group-arrow';
      arrowSpan.textContent = collapsed ? '▶' : '▼';
      header.append(nameSpan, arrowSpan);
      const toggle = () => {
        if (this._mpCollapsedGroups.has(groupName)) this._mpCollapsedGroups.delete(groupName);
        else this._mpCollapsedGroups.add(groupName);
        this._saveMyPaintCollapsedGroups();
        this._renderMyPaintPalette(true);
      };
      let tapTimer = null;
      header.onclick = (e) => {
        if (this._mpSelected?.size) { this._moveSelectedMyPaint(groupName); return; }
        if (e.target !== nameSpan) { toggle(); return; }
        // A single tap on the name toggles too, after waiting for a second tap.
        if (tapTimer) {
          clearTimeout(tapTimer);
          tapTimer = null;
          this._renameMyPaintGroup(groupName, header);
          return;
        }
        tapTimer = setTimeout(() => { tapTimer = null; toggle(); }, 260);
      };
      headWrap.append(dragBtn, header);
      section.appendChild(headWrap);

      const menu = document.createElement('div');
      menu.className = 'surface-group-menu mypaint-group-menu' + (collapsed ? ' hidden' : '');
      const innerGrid = document.createElement('div');
      innerGrid.className = 'tip-grid';
      items.forEach(({ brush, idx }) => {
        if (!brush._stamp) brush._stamp = buildMyPaintStamp(brush);
        const slot = document.createElement('div');
        slot.className = 'tip-swatch';
        slot.dataset.idx = String(idx);
        slot.title = brush.name;
        if (this.activeMyPaintIndex === idx) slot.classList.add('active-swatch');
        if (brush.thumbnail) {
          const img = document.createElement('img');
          img.src = brush.thumbnail;
          img.alt = brush.name;
          img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;';
          slot.appendChild(img);
        } else {
          const thumb = document.createElement('canvas');
          thumb.width = 64; thumb.height = 64;
          thumb.getContext('2d').drawImage(brush._stamp, 0, 0, 64, 64);
          slot._drawnCanvas = brush._stamp;
          slot.appendChild(thumb);
        }
        this._bindMyPaintSlot(slot, brush, idx);
        innerGrid.appendChild(slot);
      });
      menu.appendChild(innerGrid);
      section.appendChild(menu);
      grid.appendChild(section);
    });
    this._syncMyPaintSelection();
  }

  // Tap selects the brush; long-press starts multi-select for moving.
  // Long press + drag within the same group reorders brushes in place.
  _bindMyPaintSlot(slot, brush, idx) {
    slot.dataset.mybId = brush.id;
    let timer = null, held = false, dragging = false, x = 0, y = 0, target = null;
    const cancel = () => { clearTimeout(timer); timer = null; };
    const clearDrag = (commit = false) => {
      if (commit && dragging && target) {
        const fromIdx = Array.prototype.indexOf.call(slot.parentNode.children, slot);
        const toIdx = Array.prototype.indexOf.call(slot.parentNode.children, target);
        if (toIdx >= 0 && fromIdx !== toIdx) {
          this._reorderMyPaintBrushInGroup(slot.parentNode, fromIdx, toIdx);
        }
      }
      clearTimeout(timer);
      slot.classList.remove('tip-dragging');
      target?.classList.remove('tip-drop');
      target = null;
      dragging = false;
      held = false;
    };
    slot.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      cancel();
      held = false;
      dragging = false;
      x = e.clientX; y = e.clientY;
      timer = setTimeout(() => {
        held = true;
        dragging = true;
        slot.classList.add('tip-dragging');
        (this._mpSelected ||= new Set()).add(brush.id);
        this._syncMyPaintSelection();
      }, 500);
    });
    slot.addEventListener('pointermove', (e) => {
      if (!held) {
        if (Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel(); // scrolling
        return;
      }
      if (!dragging) {
        dragging = true;
        slot.classList.add('tip-dragging');
      }
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.tip-swatch');
      if (hit && hit !== slot && hit.parentNode === slot.parentNode) {
        target?.classList.remove('tip-drop');
        target = hit;
        target.classList.add('tip-drop');
      } else {
        target = null;
      }
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => slot.addEventListener(n, () => clearDrag(true)));
    slot.addEventListener('contextmenu', (e) => e.preventDefault());
    slot.onclick = () => {
      if (dragging) { dragging = false; return; }
      const sel = this._mpSelected;
      if (!sel?.size) { this.selectMyPaintBrush(idx); return; }
      if (sel.has(brush.id)) sel.delete(brush.id);
      else sel.add(brush.id);
      this._syncMyPaintSelection();
    };
  }

  _syncMyPaintSelection() {
    const grid = document.getElementById('tip-main-slots');
    if (!grid) return;
    const sel = this._mpSelected || new Set();
    grid.querySelectorAll('.tip-swatch[data-myb-id]').forEach((slot) => {
      slot.classList.toggle('mp-selected', sel.has(slot.dataset.mybId));
    });
    let bar = grid.querySelector('.mypaint-move-bar');
    if (!sel.size) { bar?.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'mypaint-move-bar';
      const text = document.createElement('span');
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'mini-btn';
      cancel.textContent = 'CANCEL';
      cancel.onclick = () => { this._mpSelected.clear(); this._syncMyPaintSelection(); };
      bar.append(text, cancel);
      grid.prepend(bar);
    }
    bar.firstChild.textContent = 'tap a group';
  }

  _moveSelectedMyPaint(groupName) {
    let moved = 0;
    this.myPaintStore.brushes.forEach((b) => {
      if (!this._mpSelected.has(b.id) || (b.group || 'DEFAULT') === groupName) return;
      b.group = groupName;
      moved++;
    });
    this._mpSelected.clear();
    this.myPaintStore.save();
    this._renderMyPaintPalette(true);
    this._syncMyPaintSelection();
    if (moved) this.onStatus?.(`MOVED ${moved} TO ${groupName}`);
  }

  _reorderMyPaintBrushInGroup(grid, fromIdx, toIdx) {
    // The DOM slots inside a group section correspond to the brushes in
    // myPaintStore.brushes that share the group's name. Swap the two
    // brushes in the master array by their positions in that group.
    const children = Array.from(grid.children);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    // Identify the brushes from the moved slot and target slot.
    const movedSlot = children[fromIdx];
    const targetSlot = children[toIdx];
    const movedId = movedSlot?.dataset?.mybId;
    const targetId = targetSlot?.dataset?.mybId;
    if (!movedId || !targetId) return;
    const brushes = this.myPaintStore.brushes;
    const fromB = brushes.findIndex((b) => b.id === movedId);
    const toB = brushes.findIndex((b) => b.id === targetId);
    if (fromB < 0 || toB < 0 || fromB === toB) return;
    // Swap positions
    const tmp = brushes[fromB];
    brushes[fromB] = brushes[toB];
    brushes[toB] = tmp;
    this.myPaintStore.save();
    this._renderMyPaintPalette(true);
    this._syncMyPaintSelection();
  }

  _renameMyPaintGroup(oldName, header) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'mypaint-rename-input';
    input.value = oldName;
    input.maxLength = 24;
    header.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = (keep) => {
      if (done) return;
      done = true;
      const name = input.value.trim().toUpperCase();
      const brushes = this.myPaintStore.brushes;
      const taken = brushes.some((b) => (b.group || 'DEFAULT') === name);
      if (keep && name && name !== oldName && !taken) {
        // Keep the group's place in the list and its folded state.
        const shown = Array.from(document.querySelectorAll('#tip-main-slots .mypaint-group-section'))
          .map((sec) => sec.dataset.group);
        this._mpGroupOrder = shown.map((g) => (g === oldName ? name : g));
        try { localStorage.setItem('brute_mypaint_group_order', JSON.stringify(this._mpGroupOrder)); } catch (_) {}
        brushes.forEach((b) => { if ((b.group || 'DEFAULT') === oldName) b.group = name; });
        if (this._mpCollapsedGroups.delete(oldName)) this._mpCollapsedGroups.add(name);
        this._saveMyPaintCollapsedGroups();
        this.myPaintStore.save();
      } else if (keep && taken && name !== oldName) {
        this.onStatus?.('THAT GROUP NAME IS ALREADY USED');
      }
      // The signature is unchanged on cancel, so force a rebuild.
      const grid = document.getElementById('tip-main-slots');
      if (grid) grid.dataset.mpSig = '';
      this._renderMyPaintPalette(true);
    };
    input.addEventListener('blur', () => commit(true));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing must not trigger app shortcuts
      if (e.key === 'Enter') commit(true);
      else if (e.key === 'Escape') commit(false);
    });
  }

  _generateRandomTipSettingsPreset() {
    const preset = {};
    const tactilePool = [
      () => { preset.spacing = Number((0.024 + Math.random() * 0.16).toFixed(3)); },
      () => { preset.paintHeight = Number((0.12 + Math.random() * 0.36).toFixed(2)); },
      () => { preset.oiliness = Number((0.15 + Math.random() * 0.70).toFixed(2)); },
      () => { preset.airbrush = Number((0.08 + Math.random() * 0.38).toFixed(2)); },
      () => { preset.brushSharpen = Number((0.10 + Math.random() * 0.35).toFixed(2)); },
      () => { preset.flow = Number((0.48 + Math.random() * 0.44).toFixed(2)); },
      () => { preset.opacity = Number((0.72 + Math.random() * 0.24).toFixed(2)); },
      () => { preset.jitterSize = Math.round(8 + Math.random() * 24); },
      () => { preset.jitterAngle = Math.round(15 + Math.random() * 145); },
      () => { preset.jitterPos = Math.round(6 + Math.random() * 28); },
      () => { preset.speedSize = Math.random() < 0.5 ? -Math.round(12 + Math.random() * 24) : Math.round(22 + Math.random() * 26); },
      () => { preset.speedOpacity = Math.random() < 0.5 ? -Math.round(10 + Math.random() * 18) : Math.round(18 + Math.random() * 24); },
      () => { preset.pressureSizeInfluence = Number((0.5 + Math.random() * 1.0).toFixed(2)); },
      () => { preset.pressureOpacityInfluence = Number((0.5 + Math.random() * 0.9).toFixed(2)); }
    ];

    // Fisher-Yates shuffle tactile tweaks and pick 2..4 distinct slider variations
    for (let i = tactilePool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = tactilePool[i];
      tactilePool[i] = tactilePool[j];
      tactilePool[j] = tmp;
    }
    const tweakCount = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < tweakCount; i++) {
      tactilePool[i]();
    }

    // Occasional single subtle quirk for specialty media (fluid / air / dry / sumi)
    if (Math.random() < 0.55) {
      const specialtyPool = [
        () => { preset.fluidity = Math.round(58 + Math.random() * 34); },
        () => { preset.fluidTurb = Math.round(4 + Math.random() * 22); },
        () => { preset.airGranulation = Math.round(18 + Math.random() * 44); },
        () => { preset.dryRandomness = Math.round(18 + Math.random() * 36); },
        () => { preset.sumiSplit = Math.round(28 + Math.random() * 42); }
      ];
      specialtyPool[Math.floor(Math.random() * specialtyPool.length)]();
    }

    // VERY LOW chance for hue / value color drift so main color/value intent stays under painter control
    const colorRoll = Math.random();
    if (colorRoll < 0.06) {
      preset.jitterHue = Math.round(2 + Math.random() * 4);
    } else if (colorRoll < 0.13) {
      preset.speedValue = Math.round(-30 + Math.random() * 42);
    } else if (colorRoll < 0.20) {
      preset.speedHue = Math.round(-65 + Math.random() * 55);
    }

    return preset;
  }

  _regenerateColumn(col, save = true, recordHistory = true) {
    const autoRow = Math.floor(Math.random() * 3);
    for (let row = 0; row < 3; row++) {
      const idx = row * 3 + col;
      if (recordHistory) {
        const prev = this.generatedTips[idx]?.canvas;
        if (prev) {
          this._pushTipHistorySnapshot(this.generatedTips[idx], prev);
        }
      }
      this._regenerateSlot(idx, false, row === autoRow);
    }

    this._renderPalette(true);
    if (this.activeGeneratedIndex >= 0 && (this.activeGeneratedIndex % 3 === col)) {
      this.selectedTipCanvas = this.generatedTips[this.activeGeneratedIndex].canvas;
      if (this.editorCtx && this.selectedTipCanvas) {
        this.editorCtx.save();
        this.editorCtx.globalCompositeOperation = 'source-over';
        this.editorCtx.clearRect(0, 0, 128, 128);
        this.editorCtx.drawImage(this.selectedTipCanvas, 0, 0);
        this.editorCtx.restore();
        this._lastDrawnEditorCanvas = this.selectedTipCanvas;
      }
      this._updateActiveTip();
    }
    if (save) this._scheduleSaveToStorage();
  }

  _regenerateSlot(i, save = true, withAutomation = false) {
    const t1 = this.tips[Math.floor(Math.random() * this.tips.length)];
    const t2 = this.tips[Math.floor(Math.random() * this.tips.length)];

    let rotation = 0;
    if (i % 3 === 0) rotation = Math.floor(Math.random() * 4) * 90;
    else if (i % 3 === 1) rotation = Math.floor(Math.random() * 8) * 45;
    else rotation = Math.floor(Math.random() * 360);

    let baseAlpha = 1.0;
    if (i % 3 === 0) baseAlpha = 1.0;
    else if (i % 3 === 1) baseAlpha = 0.5 + Math.random() * 0.5;
    else baseAlpha = Math.random();

    const combined = document.createElement('canvas');
    combined.width = 128; combined.height = 128;
    const cctx = combined.getContext('2d');
    cctx.save();
    cctx.translate(64, 64);
    cctx.rotate((rotation * Math.PI) / 180);
    cctx.globalAlpha = baseAlpha;
    cctx.drawImage(t1.canvas, -64, -64);
    cctx.drawImage(t2.canvas, -64, -64);
    cctx.restore();

    combined._tipVersion = ((this.generatedTips[i].canvas && this.generatedTips[i].canvas._tipVersion) || 0) + 1;
    this.generatedTips[i].canvas = combined;
    this.generatedTips[i]._cachedBlob = null;
    this.generatedTips[i]._bitmapDirty = true;
    this.generatedTips[i]._settingsDirty = true;
    this._applyDefaultAdvancedSettings(this.generatedTips[i]);

    const preset = this._generateRandomTipSettingsPreset();
    this.generatedTips[i].presetOverrides = preset;
    if (preset.paintHeight !== undefined) this.generatedTips[i].paintHeight = preset.paintHeight;
    if (preset.oiliness !== undefined) this.generatedTips[i].oiliness = preset.oiliness;
    if (preset.airbrush !== undefined) this.generatedTips[i].airbrush = preset.airbrush;

    if (typeof this.onGeneratedSlotRegenerated === 'function') {
      this.onGeneratedSlotRegenerated(i, Boolean(withAutomation), this.generatedTips[i], save);
    }

    if (save) this._scheduleSaveToStorage();
  }

  async _createDefaultTips() {
    this.tips = [];
    this.defaults = [];
    const types = DEFAULT_TIP_TYPES;

    for (let i = 0; i < types.length; i++) {
      const type = types[i];
      let canvas;

      if (type === 'triangle') {
        try {
          const resp = await fetch('./main_brushtip.png');
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const blob = await resp.blob();
          if (!blob || blob.size < 16) throw new Error('Empty tip asset');
          canvas = await this._decodeSourceToCanvas(blob);
          if (!canvas) throw new Error('Decode failed');
        } catch (_) {
          canvas = this._createShape(type);
        }
      } else {
        canvas = this._createShape(type);
      }

      const t = { canvas, _cachedBlob: null, _bitmapDirty: false, _settingsDirty: false };
      this._applyDefaultAdvancedSettings(t);
      this.tips.push(t);
      const backup = document.createElement('canvas');
      backup.width = 128; backup.height = 128;
      backup.getContext('2d').drawImage(canvas, 0, 0);
      this.defaults.push(backup);
    }
  }

  _createShape(type) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'black';

    if (type === 'rect') {
      ctx.fillRect(0, 32, 128, 64);
    } else if (type === 'circle') {
      ctx.beginPath(); ctx.arc(64, 64, 60, 0, Math.PI * 2); ctx.fill();
    } else if (type === 'triangle') {
      ctx.beginPath(); ctx.moveTo(64, 10); ctx.lineTo(118, 118); ctx.lineTo(10, 118); ctx.closePath(); ctx.fill();
    } else if (type === 'scatter') {
      for (let i = 0; i < 30; i++) {
        ctx.beginPath(); ctx.arc(Math.random() * 128, Math.random() * 128, Math.random() * 8, 0, Math.PI * 2); ctx.fill();
      }
    } else if (type === 'scratchy') {
      ctx.lineWidth = 2;
      for (let i = 0; i < 20; i++) {
        ctx.beginPath(); const y = 32 + Math.random() * 64; ctx.moveTo(10, y); ctx.lineTo(118, y + (Math.random() - 0.5) * 10); ctx.stroke();
      }
    } else if (type === 'hollow') {
      ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(64, 64, 54, 0, Math.PI * 2); ctx.stroke();
    } else if (type === 'soft') {
      const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.55, 'rgba(0,0,0,0.82)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(64, 64, 62, 0, Math.PI * 2); ctx.fill();
    } else if (type === 'diamond') {
      ctx.beginPath(); ctx.moveTo(64, 8); ctx.lineTo(120, 64); ctx.lineTo(64, 120); ctx.lineTo(8, 64); ctx.closePath(); ctx.fill();
    } else if (type === 'star') {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 58 : 23;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const x = 64 + Math.cos(a) * r;
        const y = 64 + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.fill();
    } else if (type === 'stripes') {
      for (let y = 12; y < 116; y += 16) {
        ctx.fillRect(10, y, 108, 7);
      }
    } else if (type === 'hatch') {
      ctx.save();
      ctx.translate(64, 64);
      ctx.rotate(-Math.PI / 4);
      for (let y = -120; y <= 120; y += 20) {
        ctx.fillRect(-100, y, 200, 8);
      }
      ctx.restore();
    } else if (type === 'speckle') {
      let seed = 1337;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < 180; i++) {
        ctx.globalAlpha = 0.55 + rand() * 0.45;
        ctx.beginPath();
        ctx.arc(rand() * 128, rand() * 128, 0.8 + rand() * 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (type === 'spots') {
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
          ctx.beginPath();
          ctx.arc(16 + col * 24, 16 + row * 24, 7.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (type === 'burst') {
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI * 2) / 12;
        ctx.beginPath();
        ctx.moveTo(64 + Math.cos(a) * 14, 64 + Math.sin(a) * 14);
        ctx.lineTo(64 + Math.cos(a) * 54, 64 + Math.sin(a) * 54);
        ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(64, 64, 12, 0, Math.PI * 2); ctx.fill();
    } else if (type === 'cloud') {
      ctx.beginPath();
      ctx.arc(38, 66, 28, 0, Math.PI * 2);
      ctx.arc(64, 50, 32, 0, Math.PI * 2);
      ctx.arc(92, 68, 26, 0, Math.PI * 2);
      ctx.arc(64, 80, 30, 0, Math.PI * 2);
      ctx.fill();
    }
    return c;
  }

  _setupUI() {
    let drawing = false;
    const editorContainer = document.getElementById('tip-editor-container');
    const editorCrosshair = document.getElementById('tip-editor-crosshair');

    const updateCrosshair = (e, clampInside = false) => {
      if (!editorCrosshair) return;
      if (!this.isEraser) { hideCrosshair(); return; }
      const rect = this._editorRect || this.editorCanvas.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      let lx = e.clientX - rect.left;
      let ly = e.clientY - rect.top;
      if (clampInside) {
        lx = Math.max(0, Math.min(rect.width, lx));
        ly = Math.max(0, Math.min(rect.height, ly));
      } else if (lx < 0 || ly < 0 || lx > rect.width || ly > rect.height) {
        hideCrosshair();
        return;
      }
      if (editorCrosshair.style.display !== 'block') {
        editorCrosshair.style.display = 'block';
      }
      editorCrosshair.style.transform = `translate3d(${lx - 8.5}px, ${ly - 8.5}px, 0)`;
      if (editorContainer) editorContainer.classList.add('tip-crosshair-active');
    };

    const hideCrosshair = () => {
      if (editorCrosshair && editorCrosshair.style.display !== 'none') {
        editorCrosshair.style.display = 'none';
      }
      if (editorContainer) editorContainer.classList.remove('tip-crosshair-active');
    };

    const tipsPanel = document.getElementById('panel-brush-tips');
    if (tipsPanel) {
      tipsPanel.addEventListener('pointerenter', () => { this._isPanelHovered = true; });
      tipsPanel.addEventListener('pointerleave', () => { this._isPanelHovered = false; });
      tipsPanel.addEventListener('mouseenter', () => { this._isPanelHovered = true; });
      tipsPanel.addEventListener('mouseleave', () => { this._isPanelHovered = false; });
    }

    const startDraw = (e) => {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      if (!this.isEraser) return; // strokes never paint over the stamp
      try {
        this.editorCanvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      drawing = true;
      this._isDrawingEditor = true;
      this._preStrokeSnapshot = this._cloneTipCanvas(this.editorCanvas);
      this._editorRect = this.editorCanvas.getBoundingClientRect();
      updateCrosshair(e, true);
      this._drawEditor(e, true);
    };

    const moveDraw = (e) => {
      if (e.pointerType !== 'touch' || drawing) {
        updateCrosshair(e, drawing);
      }
      if (!drawing) return;
      e.preventDefault();
      const events = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : null;
      if (events && events.length > 0) {
        for (let i = 0; i < events.length; i++) {
          this._drawEditor(events[i], false);
        }
      } else {
        this._drawEditor(e, false);
      }
    };

    const stopDraw = (e) => {
      if (drawing) {
        drawing = false;
        this._isDrawingEditor = false;
        this._finishEditorStroke();
        this._editorRect = null;
        try {
          if (e && e.pointerId !== undefined && this.editorCanvas.hasPointerCapture?.(e.pointerId)) {
            this.editorCanvas.releasePointerCapture(e.pointerId);
          }
        } catch (_) {}
        const target = this.getActiveTip();
        if (target && this._preStrokeSnapshot) {
          this._pushTipHistorySnapshot(target, this._preStrokeSnapshot);
        }
        this._preStrokeSnapshot = null;
        this._updateFromEditor();
        if (!e || e.pointerType === 'touch') {
          hideCrosshair();
        } else {
          updateCrosshair(e, false);
        }
      }
    };

    this.editorCanvas.onpointerenter = (e) => {
      this._editorRect = this.editorCanvas.getBoundingClientRect();
      if (e.pointerType !== 'touch') updateCrosshair(e, drawing);
    };
    this.editorCanvas.onpointerdown = startDraw;
    this.editorCanvas.onpointermove = moveDraw;
    this.editorCanvas.onpointerup = stopDraw;
    this.editorCanvas.onpointercancel = stopDraw;
    this.editorCanvas.onlostpointercapture = stopDraw;
    this.editorCanvas.onpointerleave = () => {
      if (!drawing) hideCrosshair();
    };

    const importBtn = document.getElementById('btn-tip-import');
    const importInput = document.getElementById('tip-file-import');
    if (importBtn && importInput) {
      importBtn.onclick = () => {
        importInput.value = '';
        importInput.click();
      };
      importInput.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const tipCanvas = await this._importImageFileToTipCanvas(file);
          if (tipCanvas) {
            this.setTipFromCanvas(tipCanvas, true);
          }
        } catch (err) {
          console.warn('Tip import failed:', err);
        } finally {
          importInput.value = '';
        }
      };
    }

    document.getElementById('btn-tip-save').onclick = () => this.saveActiveBrush();

    document.getElementById('btn-tip-reset').onclick = async () => {
      if (this.activeBrushKind === 'mypaint') { this.resetMyPaintBrush(); return; }
      if (this.activeBankIndex < 0) return;
      if (await this._restoreSavedTip()) return;
      const shaped = this.getActiveTip();
      if (shaped) { shaped.tipAngle = 0; shaped.tipRound = 1; shaped._settingsDirty = true; }
      const target = this.getActiveTip();
      if (target) {
        this._pushTipHistorySnapshot(target, target.canvas || this.editorCanvas);
      }
      const backup = this.defaults[this.activeBankIndex];
      this.editorCtx.save();
      this.editorCtx.globalCompositeOperation = 'source-over';
      this.editorCtx.clearRect(0, 0, 128, 128);
      this.editorCtx.drawImage(backup, 0, 0);
      this.editorCtx.restore();
      this._updateFromEditor();
    };

    document.getElementById('btn-tip-eraser').onclick = () => {
      this.isEraser = !this.isEraser;
        setTimeout(() => this.onEraserToggle?.(), 0);
      document.getElementById('btn-tip-eraser').classList.toggle('active-btn', this.isEraser);
    };

    document.getElementById('btn-tip-capture').onclick = () => {
      if (this.onCaptureRequest) this.onCaptureRequest();
    };

    const tabRegularBtn = document.getElementById('tab-regular-tips');
    const tabMyPaintBtn = document.getElementById('tab-mypaint-tips');
    if (tabRegularBtn) tabRegularBtn.onclick = () => this.setBrushTab('regular');
    if (tabMyPaintBtn) tabMyPaintBtn.onclick = () => this.setBrushTab('mypaint');
    this._syncTabButtons();

    const duplicateBtn = document.getElementById('btn-duplicate-tip');
    if (duplicateBtn) {
      duplicateBtn.onclick = () => {
        if (this.brushTab === 'mypaint') this.duplicateActiveMyPaintBrush();
        else this.duplicateActiveTip();
      };
    }

    const deleteBtn = document.getElementById('btn-delete-tip');
    if (deleteBtn) {
      deleteBtn.onclick = () => {
        if (this.brushTab === 'mypaint') this.deleteActiveMyPaintBrush();
        else this.deleteActiveTip();
      };
    }

    const importAppendBtn = document.getElementById('btn-import-tip');
    const appendInput = document.getElementById('tip-file-append');
    const myPaintInput = document.getElementById('mypaint-file-append');
    if (myPaintInput) {
      myPaintInput.onchange = async (e) => {
        const files = e.target.files;
        if (!files || !files.length) return;
        try {
          const fileList = Array.from(files);
          // Preview thumbnails shipped alongside brushes (pack .png files,
          // or loose .png selected together with .myb files), matched by
          // basename without extension.
          const thumbByBase = new Map();
          const collectThumb = async (name, bytes, mime) => {
            const base = name.replace(/\.[^.]+$/, '').toLowerCase();
            if (!base || thumbByBase.has(base)) return;
            const url = await imageBytesToThumbDataURL(bytes, mime);
            if (url) thumbByBase.set(base, url);
          };
          for (const file of fileList) {
            const lower = (file.name || '').toLowerCase();
            if (/\.(png|jpe?g|webp)$/.test(lower)) {
              await collectThumb(file.name, new Uint8Array(await file.arrayBuffer()), file.type || 'image/png');
            } else if (lower.endsWith('.zip')) {
              const entries = await extractZipEntries(await file.arrayBuffer());
              for (const e of entries) {
                if (/\.(png|jpe?g|webp)$/i.test(e.name)) await collectThumb(e.name, e.bytes, 'image/png');
              }
            }
          }
          const normBase = (n) => n.replace(/\.[^.]+$/, '').toLowerCase()
            .replace(/[_\- ]?(preview|prev|thumb|thumbnail)$/, '');
          const assignGroup = (brush, entryPath, zipName) => {
            // Only assign group from path/zipName if brush doesn't have its own group from the .myb file
            if (!brush.group) {
              const parts = (entryPath || '').split('/').filter(Boolean);
              if (parts.length >= 2) brush.group = parts[parts.length - 2];
              else if (zipName) brush.group = zipName.replace(/\.zip$/i, '');
              else brush.group = 'IMPORTED';
            }
            return brush;
          };
          const attachThumb = (brush, fileName) => {
            const base = normBase(fileName || brush.name || '');
            let url = thumbByBase.get(base);
            if (!url) {
              for (const [key, val] of thumbByBase.entries()) {
                if (key === base || key.startsWith(`${base}_`) || key.startsWith(`${base}-`) ||
                    base.startsWith(`${key}_`) || base.startsWith(`${key}-`)) { url = val; break; }
              }
            }
            if (url) brush.thumbnail = url;
            return brush;
          };
          // Krita presets, bundles and tips.
          const onlyTips = fileList.every((f) => /\.(png|gbr)$/i.test(f.name));
          if (onlyTips || fileList.some((f) => /\.(kpp|bundle)$/i.test(f.name))) {
            const res = await importKrita(fileList, extractZipEntries);
            res.brushes.forEach((b) => this.appendMyPaintBrush(b));
            let stored = true;
            try { localStorage.setItem('brute_krita_probe', 'x'.repeat(200000)); localStorage.removeItem('brute_krita_probe'); } catch (_) { stored = false; }
            window.alert(`${res.brushes.length} Krita brush(es) imported.\n${res.ignored} ignored (unsupported engine or unreadable).`
              + (res.missing ? `\n${res.missing} use a round tip because their tip file was missing.` : '')
              + (stored ? '' : '\nStorage is nearly full: these brushes may not be kept after closing.'));
          }
          // Collect all imported brushes first
          const importedBrushes = [];
          for (const file of fileList) {
            const lower = (file.name || '').toLowerCase();
            if (lower.endsWith('.zip')) {
              // MyPaint brush pack: import every .myb inside as its own brush.
              const entries = await extractZipEntries(await file.arrayBuffer());
              const decoder = new TextDecoder();
              for (const entry of entries) {
                if (!entry.name.toLowerCase().endsWith('.myb')) continue;
                const brush = parseMyb(decoder.decode(entry.bytes), entry.name);
                if (brush && Object.keys(brush.settings).length) {
                  importedBrushes.push({ brush: assignGroup(brush, entry.path || entry.name, file.name), fileName: entry.name });
                }
              }
            } else if (lower.endsWith('.myb')) {
              const text = await file.text();
              const brush = parseMyb(text, file.name);
              if (brush && Object.keys(brush.settings).length) {
                importedBrushes.push({ brush: assignGroup(brush, file.name, null), fileName: file.name });
              }
            }
          }
          // If any group already exists, replace its brushes with the imported set (fills in deleted brushes)
          const importedGroupNames = new Set(importedBrushes.map(({brush}) => brush.group || 'DEFAULT'));
          importedGroupNames.forEach((g) => {
            const exists = this.myPaintStore.brushes.some((b) => (b.group || 'DEFAULT') === g);
            if (exists) {
              this.myPaintStore.brushes = this.myPaintStore.brushes.filter((b) => (b.group || 'DEFAULT') !== g);
            }
          });
          // Now add all imported brushes
          importedBrushes.forEach(({brush, fileName}) => {
            this.appendMyPaintBrush(attachThumb(brush, fileName));
          });
        } catch (err) {
          console.warn('MyPaint import failed:', err);
        } finally {
          myPaintInput.value = '';
        }
      };
    }
    if (importAppendBtn && appendInput) {
      importAppendBtn.onclick = () => {
        if (this.brushTab === 'mypaint' && myPaintInput) {
          myPaintInput.value = '';
          myPaintInput.click();
          return;
        }
        appendInput.value = '';
        appendInput.click();
      };
      appendInput.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const tipCanvas = await this._importImageFileToTipCanvas(file);
          if (tipCanvas) {
            this.appendTipFromCanvas(tipCanvas);
          }
        } catch (err) {
          console.warn('Tip import (append) failed:', err);
        } finally {
          appendInput.value = '';
        }
      };
    }
  }

  async _importImageFileToTipCanvas(file) {
    if (!file) return null;
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(file);
        try {
          return buildTipCanvasFromSource(bmp, 'import');
        } finally {
          if (bmp.close) bmp.close();
        }
      } catch (_) {}
    }
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image import failed'));
        el.src = objUrl;
      });
      return buildTipCanvasFromSource(img, 'import');
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  setTipFromCanvas(canvas, recordHistory = true) {
    const c = buildTipCanvasFromSource(canvas, 'raw');
    if (!c) return;
    c._tipVersion = ((this.selectedTipCanvas && this.selectedTipCanvas._tipVersion) || 0) + 1;

    let target = null;
    if (this.activeBankIndex >= 0 && this.tips[this.activeBankIndex]) {
      target = this.tips[this.activeBankIndex];
    } else if (this.activeGeneratedIndex >= 0 && this.generatedTips[this.activeGeneratedIndex]) {
      target = this.generatedTips[this.activeGeneratedIndex];
    } else if (this.tips[0]) {
      this.activeBankIndex = 0;
      this.activeGeneratedIndex = -1;
      target = this.tips[0];
    }

    if (target) {
      if (recordHistory && target.canvas) {
        this._pushTipHistorySnapshot(target, target.canvas);
      }
      target.canvas = c;
      target._cachedBlob = null;
      target._bitmapDirty = true;
    }

    this.selectedTipCanvas = c;
    this.editorCtx.save();
    this.editorCtx.globalCompositeOperation = 'source-over';
    this.editorCtx.clearRect(0, 0, 128, 128);
    this.editorCtx.drawImage(c, 0, 0);
    this.editorCtx.restore();
    this._lastDrawnEditorCanvas = c;

    this._renderPalette(true);
    this._updateActiveTip();
    this._scheduleSaveToStorage();
  }

  _getEditorPoint(e) {
    let rect = this._editorRect;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      rect = this.editorCanvas.getBoundingClientRect();
      this._editorRect = rect;
    }
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 128;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 128;
    const isPen = e.pointerType === 'pen' && typeof e.pressure === 'number' && e.pressure > 0;
    const pressure = isPen ? Math.max(0.05, Math.min(1.0, e.pressure)) : 1.0;
    const baseR = this.isEraser ? 6.0 : 5.0;
    const r = isPen ? (1.2 + Math.pow(pressure, 0.8) * (this.isEraser ? 6.0 : 5.4)) : baseR;
    return { x, y, r, isPen };
  }

  _strokeEditorSegment(ax, ay, ar, cx, cy, cr, bx, by, br, isQuadratic = true) {
    const ctx = this.editorCtx;
    ctx.save();
    ctx.globalCompositeOperation = this.isEraser ? 'destination-out' : 'source-over';
    ctx.globalAlpha = 1.0;

    if (!this._strokeIsPen && Math.abs(ar - br) < 0.05) {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = br * 2.0;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      if (isQuadratic) {
        ctx.quadraticCurveTo(cx, cy, bx, by);
      } else {
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
    } else {
      ctx.fillStyle = '#000000';
      const len = isQuadratic
        ? (Math.hypot(cx - ax, cy - ay) + Math.hypot(bx - cx, by - cy))
        : Math.hypot(bx - ax, by - ay);
      const steps = Math.max(1, Math.ceil(len * 2.8));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        let px, py, pr;
        if (isQuadratic) {
          const inv = 1 - t;
          px = inv * inv * ax + 2 * inv * t * cx + t * t * bx;
          py = inv * inv * ay + 2 * inv * t * cy + t * t * by;
          pr = inv * inv * ar + 2 * inv * t * cr + t * t * br;
        } else {
          px = ax + (bx - ax) * t;
          py = ay + (by - ay) * t;
          pr = ar + (br - ar) * t;
        }
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.6, pr), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawEditor(e, isStart = false) {
    const pt = this._getEditorPoint(e);

    if (isStart || !this._strokePts) {
      this._strokeIsPen = pt.isPen;
      this._strokePts = [pt];
      this._lastMid = { x: pt.x, y: pt.y, r: pt.r };
      const ctx = this.editorCtx;
      ctx.save();
      ctx.globalCompositeOperation = this.isEraser ? 'destination-out' : 'source-over';
      ctx.globalAlpha = 1.0;
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    const pts = this._strokePts;
    const prev = pts[pts.length - 1];
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.25) return;

    if (pt.isPen) {
      pt.r = prev.r + (pt.r - prev.r) * 0.45;
    }
    pts.push(pt);

    const mid = {
      x: (prev.x + pt.x) * 0.5,
      y: (prev.y + pt.y) * 0.5,
      r: (prev.r + pt.r) * 0.5
    };

    if (pts.length === 2) {
      this._strokeEditorSegment(
        this._lastMid.x, this._lastMid.y, this._lastMid.r,
        prev.x, prev.y, prev.r,
        mid.x, mid.y, mid.r,
        false
      );
    } else {
      this._strokeEditorSegment(
        this._lastMid.x, this._lastMid.y, this._lastMid.r,
        prev.x, prev.y, prev.r,
        mid.x, mid.y, mid.r,
        true
      );
    }
    this._lastMid = mid;
  }

  _finishEditorStroke() {
    if (!this._strokePts || !this._lastMid) return;
    if (this._strokePts.length >= 2) {
      const last = this._strokePts[this._strokePts.length - 1];
      this._strokeEditorSegment(
        this._lastMid.x, this._lastMid.y, this._lastMid.r,
        last.x, last.y, last.r,
        last.x, last.y, last.r,
        false
      );
    }
    this._strokePts = null;
    this._lastMid = null;
  }

  _updateFromEditor() {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    c.getContext('2d').drawImage(this.editorCanvas, 0, 0);
    c._tipVersion = ((this.selectedTipCanvas && this.selectedTipCanvas._tipVersion) || 0) + 1;
    this.selectedTipCanvas = c;
    this._lastDrawnEditorCanvas = c;

    let target = null;
    if (this.activeBankIndex >= 0 && this.tips[this.activeBankIndex]) {
      target = this.tips[this.activeBankIndex];
    } else if (this.activeGeneratedIndex >= 0 && this.generatedTips[this.activeGeneratedIndex]) {
      target = this.generatedTips[this.activeGeneratedIndex];
    }
    if (target) {
      target.canvas = c;
      target._cachedBlob = null;
      target._bitmapDirty = true;
    }

    this._renderPalette(true);
    this._updateActiveTip();
    this._scheduleSaveToStorage();
  }

  normalizeActiveSelection() {
    let idx = Number.isFinite(Number(this.activeBankIndex)) ? Math.floor(Number(this.activeBankIndex)) : 0;
    if (idx < 0 || idx >= this.tips.length) idx = 0;
    this.activeBankIndex = idx;
    this.activeGeneratedIndex = -1;
    return idx;
  }

  selectMainTip(index) {
    const tip = this.tips[index];
    if (!tip) return false;
    this.activeBrushKind = 'regular';
    if (this.activeBankIndex === index && this.activeGeneratedIndex === -1) return true;
    this.activeBankIndex = index;
    this.activeGeneratedIndex = -1;
    this.selectedTipCanvas = tip.canvas;
    if (this.editorCtx && tip.canvas) {
      this.editorCtx.save();
      this.editorCtx.globalCompositeOperation = 'source-over';
      this.editorCtx.clearRect(0, 0, 128, 128);
      this.editorCtx.drawImage(tip.canvas, 0, 0);
      this.editorCtx.restore();
      this._lastDrawnEditorCanvas = tip.canvas;
    }
    this._renderPalette(false);
    this._updateActiveTip();
    this._saveActiveIndices();
    return true;
  }

  duplicateActiveTip() {
    let srcIdx = (this.activeBankIndex >= 0 && this.tips[this.activeBankIndex]) ? this.activeBankIndex : 0;
    const source = this.tips[srcIdx];
    if (!source || !source.canvas) return false;

    const newIdx = this.tips.length;
    const clone = this._cloneTipCanvas(source.canvas);
    clone._tipVersion = ((source.canvas && source.canvas._tipVersion) || 0) + 1;

    const tip = { canvas: clone, _cachedBlob: null, _bitmapDirty: true, _settingsDirty: true };
    this._applyDefaultAdvancedSettings(tip, this._extractTipSettings(source));
    tip._cachedBlob = null;
    tip._bitmapDirty = true;
    tip._settingsDirty = true;

    this.tips.push(tip);
    const backup = document.createElement('canvas');
    backup.width = 128; backup.height = 128;
    const srcBackup = this.defaults[srcIdx];
    backup.getContext('2d').drawImage(srcBackup || source.canvas, 0, 0);
    this.defaults.push(backup);

    if (typeof this.onTipDuplicated === 'function') {
      try {
        this.onTipDuplicated(srcIdx, newIdx, source, tip);
      } catch (err) {
        console.warn('Tip duplicate hook failed:', err);
      }
    }

    this.selectMainTip(newIdx);
    this._scheduleSaveToStorage();
    this._renderPalette(true);
    const grid = document.getElementById('tip-main-slots');
    const lastSlot = grid && grid.lastElementChild;
    if (lastSlot && typeof lastSlot.scrollIntoView === 'function') {
      lastSlot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return true;
  }

  appendTipFromCanvas(sourceCanvas) {
    if (!sourceCanvas) return false;
    const c = buildTipCanvasFromSource(sourceCanvas, 'raw') || this._cloneTipCanvas(sourceCanvas);
    if (!c) return false;
    c._tipVersion = 1;

    const tip = { canvas: c, _cachedBlob: null, _bitmapDirty: true, _settingsDirty: true };
    this._applyDefaultAdvancedSettings(tip);
    tip._cachedBlob = null;
    tip._bitmapDirty = true;
    tip._settingsDirty = true;

    const newIdx = this.tips.length;
    this.tips.push(tip);
    const backup = document.createElement('canvas');
    backup.width = 128; backup.height = 128;
    backup.getContext('2d').drawImage(c, 0, 0);
    this.defaults.push(backup);

    if (typeof this.onTipImported === 'function') {
      try {
        this.onTipImported(newIdx, tip);
      } catch (err) {
        console.warn('Tip import hook failed:', err);
      }
    }

    this.selectMainTip(newIdx);
    this._scheduleSaveToStorage();
    this._renderPalette(true);
    const grid = document.getElementById('tip-main-slots');
    const lastSlot = grid && grid.lastElementChild;
    if (lastSlot && typeof lastSlot.scrollIntoView === 'function') {
      lastSlot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return true;
  }

  deleteActiveTip() {
    if (this.tips.length <= 1) return false;
    let idx = this.activeBankIndex;
    if (!this.tips[idx]) idx = 0;
    const oldLen = this.tips.length;
    const [removed] = this.tips.splice(idx, 1);
    if (this.defaults[idx]) this.defaults.splice(idx, 1);

    // Tips after the deleted one shift down a slot: force those slots to be
    // rewritten at their new indices, and drop the now-trailing slot.
    for (let i = idx; i < this.tips.length; i++) {
      this.tips[i]._settingsDirty = true;
    }
    if (this.storage?.deleteTipSlot) {
      this.storage.deleteTipSlot(`main_${oldLen - 1}`).catch(() => {});
      // Also delete it again after the next slot flush, in case an in-flight
      // save rewrites the trailing slot (which would resurrect a phantom tip).
      if (!Array.isArray(this._pendingTipSlotDeletes)) this._pendingTipSlotDeletes = [];
      this._pendingTipSlotDeletes.push(`main_${oldLen - 1}`);
    }

    if (typeof this.onTipDeleted === 'function') {
      try {
        this.onTipDeleted(idx, removed);
      } catch (err) {
        console.warn('Tip delete hook failed:', err);
      }
    }

    const nextIdx = Math.min(idx, this.tips.length - 1);
    this.activeBankIndex = nextIdx;
    this.activeGeneratedIndex = -1;
    const tip = this.tips[nextIdx];
    this.selectedTipCanvas = tip.canvas;
    if (this.editorCtx && tip.canvas) {
      this.editorCtx.save();
      this.editorCtx.globalCompositeOperation = 'source-over';
      this.editorCtx.clearRect(0, 0, 128, 128);
      this.editorCtx.drawImage(tip.canvas, 0, 0);
      this.editorCtx.restore();
      this._lastDrawnEditorCanvas = tip.canvas;
    }

    this._renderPalette(true);
    this._updateActiveTip();
    this._saveActiveIndices();
    this._scheduleSaveToStorage();
    return true;
  }

  _renderPalette(forceRedraw = false) {
    queueMicrotask(() => this._markColorTips());
    if (!this._isUiReady) return;
    this._syncTabButtons();
    if (this.brushTab === 'mypaint') {
      this._renderMyPaintPalette(forceRedraw);
      return;
    }
    this._mpSelected?.clear();
    const mainGrid = document.getElementById('tip-main-slots');
    if (mainGrid) {
      const existingMain = mainGrid.querySelectorAll('.tip-swatch');
      if (existingMain.length === this.tips.length && mainGrid.dataset.paletteKind === 'regular') {
        existingMain.forEach((slot, i) => {
          const tObj = this.tips[i];
          slot.classList.toggle('active-swatch', this.activeBankIndex === i);
          slot.classList.toggle('is-interactive', Boolean(tObj?.interactiveEnabled));
          slot.classList.toggle('is-gif', Boolean(tObj?.hasGifFrames));
          const tipCanvas = tObj?.canvas;
          if (tipCanvas && (forceRedraw || slot._drawnCanvas !== tipCanvas)) {
            const thumb = slot.querySelector('canvas');
            if (thumb) {
              const tctx = thumb.getContext('2d');
              tctx.clearRect(0, 0, 64, 64);
              tctx.drawImage(tipCanvas, 0, 0, 64, 64);
              slot._drawnCanvas = tipCanvas;
            }
          }
        });
      } else {
        mainGrid.dataset.paletteKind = 'regular';
        mainGrid.classList.add('tip-grid');
        mainGrid.innerHTML = '';
        this.tips.forEach((tip, i) => {
          const slot = document.createElement('div');
          slot.className = 'tip-swatch';
          slot.title = i < 6 ? `Brush Tip ${i + 1} (Alt+${i + 1})` : `Brush Tip ${i + 1}`;
          if (this.activeBankIndex === i) slot.classList.add('active-swatch');
          if (tip.interactiveEnabled) slot.classList.add('is-interactive');
          if (tip.hasGifFrames) slot.classList.add('is-gif');

          const thumb = document.createElement('canvas');
          thumb.width = 64; thumb.height = 64;
          if (tip?.canvas) {
            thumb.getContext('2d').drawImage(tip.canvas, 0, 0, 64, 64);
            slot._drawnCanvas = tip.canvas;
          } else {
            slot._drawnCanvas = null;
          }
          slot.appendChild(thumb);

          this._bindTipSlot(slot, i);
          mainGrid.appendChild(slot);
        });
      }
    }
  }

  // Tap selects; long-press then drag moves the texture.
  _bindTipSlot(slot, i) {
    let timer = null, dragging = false, moved = false, x = 0, y = 0, target = null;
    const clear = () => {
      clearTimeout(timer);
      slot.classList.remove('tip-dragging');
      target?.classList.remove('tip-drop');
      target = null;
      dragging = false;
    };
    slot.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      clear();
      moved = false;
      x = e.clientX; y = e.clientY;
      timer = setTimeout(() => {
        dragging = moved = true;
        slot.classList.add('tip-dragging');
        try { slot.setPointerCapture(e.pointerId); } catch (_) {}
      }, 450);
    });
    slot.addEventListener('pointermove', (e) => {
      if (!dragging) {
        if (Math.hypot(e.clientX - x, e.clientY - y) > 10) clearTimeout(timer); // scrolling
        return;
      }
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.tip-swatch');
      target?.classList.remove('tip-drop');
      target = hit && hit !== slot && hit.parentNode === slot.parentNode ? hit : null;
      target?.classList.add('tip-drop');
    });
    slot.addEventListener('pointerup', () => {
      const to = dragging && target ? Array.prototype.indexOf.call(slot.parentNode.children, target) : -1;
      clear();
      if (to >= 0) this.moveTip(i, to);
    });
    slot.addEventListener('pointercancel', clear);
    slot.addEventListener('touchmove', (e) => { if (dragging) e.preventDefault(); }, { passive: false });
    slot.addEventListener('contextmenu', (e) => e.preventDefault());
    slot.onclick = () => {
      if (moved) { moved = false; return; }
      this.selectMainTip(i);
    };
  }

  moveTip(from, to) {
    const n = this.tips.length;
    if (from === to || from < 0 || to < 0 || from >= n || to >= n) return;
    const order = this.tips.map((_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    this.tips = order.map((i) => this.tips[i]);
    if (this.defaults.length === n) this.defaults = order.map((i) => this.defaults[i]);
    // Slots are saved by position: rewrite the ones whose texture changed.
    order.forEach((old, i) => { if (old !== i) this.tips[i]._bitmapDirty = this.tips[i]._settingsDirty = true; });
    if (this.activeBankIndex >= 0) this.activeBankIndex = order.indexOf(this.activeBankIndex);
    this._renderPalette(true);
    this._saveActiveIndices();
    this._scheduleSaveToStorage();
  }

  _markColorTips() {
    const slots = document.querySelectorAll('#tip-main-slots .tip-swatch:not([data-myb-id])');
    slots.forEach((slot, i) => {
      const on = isColorTip(this.tips[i]?.canvas);
      slot.querySelectorAll('canvas').forEach((c) => c.classList.toggle('color-tip', on));
    });
    const current = isColorTip(this.tips[this.activeBankIndex]?.canvas);
    document.getElementById('tip-editor-canvas')?.classList.toggle('color-tip', current);
    document.getElementById('tip-editor-preview')?.classList.toggle('color-tip', current);
  }

  _saveActiveIndices() {
    if (!this.storage) return;
    if (
      this._lastSavedBankIdx === this.activeBankIndex &&
      this._lastSavedGenIdx === this.activeGeneratedIndex &&
      this._lastSavedTipCount === this.tips.length
    ) {
      return;
    }
    this._lastSavedBankIdx = this.activeBankIndex;
    this._lastSavedGenIdx = this.activeGeneratedIndex;
    this._lastSavedTipCount = this.tips.length;
    this.storage.saveUiState('tip_indices', {
      bankIdx: this.activeBankIndex,
      genIdx: this.activeGeneratedIndex,
      count: this.tips.length
    }).catch(() => {});
  }

  updateActiveTipSettings(height, oiliness, airbrush) {
    let target = null;
    if (this.activeBankIndex >= 0) {
      target = this.tips[this.activeBankIndex];
    } else if (this.activeGeneratedIndex >= 0) {
      target = this.generatedTips[this.activeGeneratedIndex];
    }

    if (target) {
      if (height !== undefined) target.paintHeight = height;
      if (oiliness !== undefined) target.oiliness = oiliness;
      if (airbrush !== undefined) target.airbrush = airbrush;
      target._settingsDirty = true;
      this._scheduleSaveToStorage();
    }
  }

  getActiveTip() {
    if (this.activeBankIndex >= 0) {
      return this.tips[this.activeBankIndex];
    } else if (this.activeGeneratedIndex >= 0) {
      return this.generatedTips[this.activeGeneratedIndex];
    }
    return null;
  }

  updateActiveTipAdvancedSettings(key, val) {
    const target = this.getActiveTip();
    if (target) {
      target[key] = val;
      target._settingsDirty = true;
      this._scheduleSaveToStorage();
    }
  }

  _updateActiveTip() {
    this.refreshTip();
  }

  refreshTip(skipStorage = false) {
    if (this.activeBrushKind === 'mypaint' && this.activeMyPaintIndex >= 0 && this.myPaintStore.brushes[this.activeMyPaintIndex]) {
      const brush = this.myPaintStore.brushes[this.activeMyPaintIndex];
      if (!brush._stamp) brush._stamp = buildMyPaintStamp(brush);
      this.selectedTipCanvas = brush._stamp;
      if (typeof this.onMyPaintBrushSelected === 'function') {
        this.onMyPaintBrushSelected(brush, brush._stamp, myPaintEngineParams(brush), {});
      }
      return;
    }
    let tip = null;
    if (this.activeBankIndex >= 0) {
      tip = this.tips[this.activeBankIndex];
    } else if (this.activeGeneratedIndex >= 0) {
      tip = this.generatedTips[this.activeGeneratedIndex];
    } else {
      tip = { canvas: this.selectedTipCanvas, paintHeight: 0, oiliness: 0.5, airbrush: 0 };
    }

    if (tip && tip.canvas) {
      if (!tip.canvas._tipVersion) tip.canvas._tipVersion = 1;
      this.selectedTipCanvas = tip.canvas;
      if (this.editorCtx && this._lastDrawnEditorCanvas !== tip.canvas) {
        this.editorCtx.save();
        this.editorCtx.globalCompositeOperation = 'source-over';
        this.editorCtx.clearRect(0, 0, 128, 128);
        this.editorCtx.drawImage(tip.canvas, 0, 0);
        this.editorCtx.restore();
        this._lastDrawnEditorCanvas = tip.canvas;
      }
    }

    if (this.onTipChange) {
      this.onTipChange(tip.canvas, tip.paintHeight, tip.oiliness, tip.airbrush, skipStorage);
    }
  }

  _scheduleSaveToStorage(delayMs = 500) {
    if (!this.storage) return;
    this._storageDirty = true;
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    if (this._saveIdleId && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this._saveIdleId);
      this._saveIdleId = null;
    }
    const attemptFlush = () => {
      this._saveTimer = null;
      if (this.shouldDeferSave && this.shouldDeferSave()) {
        this._saveTimer = setTimeout(attemptFlush, 400);
        return;
      }
      const runSave = () => {
        this._saveIdleId = null;
        if (this.shouldDeferSave && this.shouldDeferSave()) {
          this._saveTimer = setTimeout(attemptFlush, 400);
          return;
        }
        this._saveToStorage();
      };
      if (typeof requestIdleCallback === 'function') {
        this._saveIdleId = requestIdleCallback(runSave, { timeout: 1000 });
      } else {
        runSave();
      }
    };
    this._saveTimer = setTimeout(attemptFlush, delayMs);
  }

  flushPendingSave() {
    if (!this._storageDirty) return;
    this._saveToStorage();
  }

  async _saveToStorage() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    if (this._saveIdleId && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this._saveIdleId);
      this._saveIdleId = null;
    }
    this._storageDirty = false;
    if (!this.storage) return;

    this._saveActiveIndices();

    const saveDirtySlot = async (slotId, tip) => {
      if (!tip || (!tip._bitmapDirty && !tip._settingsDirty)) return;
      const needsBitmap = tip._bitmapDirty;
      tip._bitmapDirty = false;
      tip._settingsDirty = false;

      let blob = tip._cachedBlob;
      if ((needsBitmap || !blob) && tip.canvas) {
        blob = await this._canvasToBlob(tip.canvas);
        if (blob) tip._cachedBlob = blob;
      }
      await this.storage.saveTipSlot(slotId, {
        blob: blob || null,
        settings: this._extractTipSettings(tip),
        updatedAt: Date.now()
      });
    };

    const ops = [];
    for (let i = 0; i < this.tips.length; i++) {
      if (this.tips[i]._bitmapDirty || this.tips[i]._settingsDirty) {
        ops.push(saveDirtySlot(`main_${i}`, this.tips[i]));
      }
    }
    for (let i = 0; i < this.generatedTips.length; i++) {
      if (this.generatedTips[i]._bitmapDirty || this.generatedTips[i]._settingsDirty) {
        ops.push(saveDirtySlot(`gen_${i}`, this.generatedTips[i]));
      }
    }
    if (ops.length > 0) {
      await Promise.all(ops).catch(() => {});
    }
    if (Array.isArray(this._pendingTipSlotDeletes) && this._pendingTipSlotDeletes.length > 0) {
      const pending = this._pendingTipSlotDeletes;
      this._pendingTipSlotDeletes = [];
      if (this.storage?.deleteTipSlot) {
        await Promise.all(pending.map((slotId) => this.storage.deleteTipSlot(slotId).catch(() => {})));
      }
    }
  }
}
