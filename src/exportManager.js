// Export pipeline:
//  - Quick PNG/JPEG export -> <Pictures>/Brute (shows up in the Android gallery)
//  - Layered PSD export    -> <Documents>/Brute
//  - Device saving via @capacitor/filesystem, plus a tiny native
//    "AllFilesAccess" plugin (injected at build time) that asks Android for
//    "All files access" so the shared Pictures/Documents folders are writable.
import { LAYERS_COUNT } from './constants.js';
import { Capacitor, registerPlugin } from '@capacitor/core';

// Native helper plugin (registered from assets/capacitor.plugins.json).
const AllFilesAccess = registerPlugin('AllFilesAccess');

// ---------------------------------------------------------------- settings
export const EXPORT_FORMAT_KEY = 'brute_export_format'; // 'png' | 'jpeg'

export function getExportFormat() {
  try {
    const v = localStorage.getItem(EXPORT_FORMAT_KEY);
    if (v === 'png' || v === 'jpeg') return v;
  } catch (_) {}
  return 'png';
}

export function setExportFormat(fmt) {
  const v = (fmt === 'jpeg') ? 'jpeg' : 'png';
  try { localStorage.setItem(EXPORT_FORMAT_KEY, v); } catch (_) {}
  return v;
}

// ---------------------------------------------------------------- helpers
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function dataUrlBase64(dataUrl) {
  const i = dataUrl.indexOf(',');
  return i >= 0 ? dataUrl.slice(i + 1) : '';
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(binary);
}

function downloadFallback(filename, dataUrl) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function getFilesystemModule() {
  try {
    return await import('@capacitor/filesystem');
  } catch (_) {
    return null;
  }
}

// Android fullscreen: hide the status bar and navigation (bottom) bars,
// and reserve a permanent top inset the size of the status bar (notch
// space) that does NOT scale with the interface-scale zoom. The inset is
// exposed as the --top-inset CSS variable (dp -> CSS px from the native side).
export async function applyAndroidFullscreen() {
  if (!Capacitor.isNativePlatform || !Capacitor.isNativePlatform()) return;
  try {
    const st = await AllFilesAccess.check();
    const dp = st && Number(st.statusBarHeightDp);
    if (dp > 0) {
      // Leave only a small status-bar-height space at the top. The raw dimen
      // plus the top toolbar's own top padding overshoots it (measured on
      // device: status bar 104px vs 116px band), so scale to 90%; then
      // VARIANT (no-top-band): band completely removed (0px).
      document.documentElement.style.setProperty('--top-inset', '0px');
    }
    await AllFilesAccess.fullscreen();
  } catch (_) {}
}

// Ask the OS for "All files access" (needed on Android 11+ to write into the
// shared Pictures / Documents folders). Returns true when access is granted.
export async function ensureAllFilesAccess(app) {
  if (!Capacitor.isNativePlatform || !Capacitor.isNativePlatform()) return true;
  try {
    const st = await AllFilesAccess.check();
    if (st && st.granted) return true;
    app?._status?.('ALLOW "ALL FILES ACCESS" IN THE SETTINGS SCREEN, THEN RETRY');
    await AllFilesAccess.request();
    const st2 = await AllFilesAccess.check();
    return !!(st2 && st2.granted);
  } catch (_) {
    return false;
  }
}

// Save a base64 payload to the device.
//  - kind: 'picture' -> Pictures/Brute (gallery); 'document' -> Documents/Brute
// Always falls back to app-scoped storage and then a browser download.
export async function saveFileToDevice(app, { filename, dataBase64, mime }, { kind = 'document' } = {}) {
  const fs = await getFilesystemModule();
  const dataUrl = `data:${mime};base64,${dataBase64}`;
  if (fs && fs.Filesystem) {
    const { Filesystem, Directory } = fs;
    const granted = await ensureAllFilesAccess(app);

    const publicAttempts = [];
    if (kind === 'picture' && Directory.ExternalStorage !== undefined) {
      publicAttempts.push({ dir: Directory.ExternalStorage, sub: 'Pictures/Brute' });
    }
    if (kind === 'document' && Directory.Documents !== undefined) {
      publicAttempts.push({ dir: Directory.Documents, sub: 'Brute' });
    }
    const appAttempts = [];
    if (Directory.External !== undefined) appAttempts.push({ dir: Directory.External, sub: 'Brute' });

    const attempts = granted ? [...publicAttempts, ...appAttempts] : [...appAttempts];

    for (const at of attempts) {
      try {
        if (at.sub) {
          try { await Filesystem.mkdir({ path: at.sub, directory: at.dir, recursive: true }); } catch (_) {}
        }
        const path = at.sub ? `${at.sub}/${filename}` : filename;
        await Filesystem.writeFile({ path, data: dataBase64, directory: at.dir, recursive: true });
        let uri = path;
        try {
          const r = await Filesystem.getUri({ path, directory: at.dir });
          if (r && r.uri) uri = r.uri;
        } catch (_) {}
        const needsAccess = !granted && publicAttempts.length > 0;
        return { ok: true, native: true, path: uri, needsAccess };
      } catch (_) { /* try next location */ }
    }

    if (!granted && publicAttempts.length) {
      // Ask, then retry the public location once so the file lands in the
      // shared folder the user expects.
      try {
        await AllFilesAccess.request();
        const nowGranted = await ensureAllFilesAccess(app);
        if (nowGranted) {
          const at = publicAttempts[0];
          await Filesystem.mkdir({ path: at.sub, directory: at.dir, recursive: true });
          const path = `${at.sub}/${filename}`;
          await Filesystem.writeFile({ path, data: dataBase64, directory: at.dir, recursive: true });
          let uri = path;
          try { const r = await Filesystem.getUri({ path, directory: at.dir }); if (r && r.uri) uri = r.uri; } catch (_) {}
          return { ok: true, native: true, path: uri };
        }
      } catch (_) {}
    }
  }

  downloadFallback(filename, dataUrl);
  return { ok: true, native: false, path: filename };
}

// ---------------------------------------------------------------- geometry
export function computeDocumentBounds(app) {
  const eng = app.engine;
  if (!eng) return { x: 0, y: 0, w: 1, h: 1 };
  if (eng.isStatic) {
    return { x: -eng.staticWidth / 2, y: -eng.staticHeight / 2, w: eng.staticWidth, h: eng.staticHeight };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  eng.chunks.forEach((c) => {
    minX = Math.min(minX, c.cx * eng.chunkSize);
    minY = Math.min(minY, c.cy * eng.chunkSize);
    maxX = Math.max(maxX, (c.cx + 1) * eng.chunkSize);
    maxY = Math.max(maxY, (c.cy + 1) * eng.chunkSize);
  });
  if (minX === Infinity) {
    const cw = eng.container?.clientWidth || 1024;
    const ch = eng.container?.clientHeight || 1024;
    return { x: -cw / 2, y: -ch / 2, w: cw, h: ch };
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function layerChunkRect(eng, chunk) {
  const lx = eng.isStatic ? -eng.staticWidth / 2 : chunk.cx * eng.chunkSize;
  const ly = eng.isStatic ? -eng.staticHeight / 2 : chunk.cy * eng.chunkSize;
  const w = eng.isStatic ? eng.staticWidth : eng.chunkSize;
  const h = eng.isStatic ? eng.staticHeight : eng.chunkSize;
  return { lx, ly, w, h };
}

function drawBackground(app, ctx, bounds) {
  const eng = app.engine;
  ctx.fillStyle = eng.canvasBg || '#ffffff';
  ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);

  try {
    if (eng.surfaceManager && eng.surfaceManager.isActive && eng.surfaceManager.bgOpacity > 0.01) {
      const surfCanvas = eng.surfaceManager.getColorCanvas();
      if (surfCanvas) {
        const pat = ctx.createPattern(surfCanvas, 'repeat');
        if (pat) {
          const sc = (eng.surfaceManager.scale || 340) / surfCanvas.width;
          ctx.save();
          ctx.globalAlpha = eng.surfaceManager.bgOpacity;
          ctx.scale(sc, sc);
          ctx.fillStyle = pat;
          ctx.fillRect(bounds.x / sc, bounds.y / sc, bounds.w / sc, bounds.h / sc);
          ctx.restore();
        }
      }
    }
  } catch (_) {}

  try {
    if (eng.showGrid) {
      if (!eng._gridCanvas) eng._generateGridTexture();
      if (eng._gridCanvas) {
        const pattern = ctx.createPattern(eng._gridCanvas, 'repeat');
        if (pattern) {
          const originX = eng.isStatic ? -eng.staticWidth / 2 : 0;
          const originY = eng.isStatic ? -eng.staticHeight / 2 : 0;
          ctx.save();
          ctx.translate(originX, originY);
          ctx.fillStyle = pattern;
          ctx.fillRect(bounds.x - originX, bounds.y - originY, bounds.w, bounds.h);
          ctx.restore();
        }
      }
    }
  } catch (_) {}
}

function drawReferencesLayer(app, ctx) {
  const eng = app.engine;
  const ls = eng.layerSettings?.[0];
  if (ls && ls.visible === false) return;
  const layerOpacity = (ls && ls.opacity !== undefined) ? ls.opacity : 1;
  if (layerOpacity <= 0.001) return;
  const layerBw = !!(ls && ls.bw);
  ctx.save();
  if (layerBw && 'filter' in ctx) ctx.filter = 'grayscale(100%)';
  (eng.referenceImages || []).forEach((ref) => {
    if (!ref || !ref.img) return;
    ctx.save();
    ctx.translate(ref.x, ref.y);
    ctx.rotate(ref.rotation || 0);
    ctx.scale(ref.scale || 1, ref.scale || 1);
    if (ref.mirrorX) ctx.scale(-1, 1);
    if (ref.mirrorY) ctx.scale(1, -1);
    ctx.globalAlpha = (ref.opacity !== undefined ? ref.opacity : 1) * layerOpacity;
    ctx.drawImage(ref.img, -ref.img.width / 2, -ref.img.height / 2);
    ctx.restore();
  });
  ctx.restore();
}

function drawPaintLayer(app, ctx, layerIndex) {
  const eng = app.engine;
  const ls = eng.layerSettings?.[layerIndex];
  if (ls && ls.visible === false) return;
  const layerOpacity = (ls && ls.opacity !== undefined) ? ls.opacity : 1;
  if (layerOpacity <= 0.001) return;
  const layerBw = !!(ls && ls.bw);
  ctx.save();
  ctx.globalAlpha = layerOpacity;
  if (layerBw && 'filter' in ctx) ctx.filter = 'grayscale(100%)';
  eng.chunks.forEach((chunk) => {
    if (chunk.isEmpty && chunk.isEmpty[layerIndex]) return;
    const lc = chunk.canvases ? chunk.canvases[layerIndex] : null;
    if (!lc || lc.width <= 0 || lc.height <= 0) return;
    const r = layerChunkRect(eng, chunk);
    ctx.drawImage(lc, r.lx, r.ly, r.w, r.h);
  });
  ctx.restore();
}

export function compositeDocumentToCanvas(app, { alpha = false, maxDim = 5000 } = {}) {
  const eng = app.engine;
  if (eng?.flushPendingGpuCommits) eng.flushPendingGpuCommits();
  const b = computeDocumentBounds(app);
  const scale = Math.min(1, maxDim / Math.max(b.w, b.h));
  const outW = Math.max(1, Math.round(b.w * scale));
  const outH = Math.max(1, Math.round(b.h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-b.x, -b.y);
  if (!alpha) drawBackground(app, ctx, b);
  const order = eng.getLayerOrder ? eng.getLayerOrder() : Array.from({ length: LAYERS_COUNT }, (_, i) => i);
  order.forEach((i) => {
    if (i === 0) drawReferencesLayer(app, ctx);
    else drawPaintLayer(app, ctx, i);
  });
  ctx.restore();

  if (eng?.promoteAllToGPU) eng.promoteAllToGPU();
  return canvas;
}

function renderSingleLayerCanvas(app, layerIndex, bounds, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bounds.w * scale));
  canvas.height = Math.max(1, Math.round(bounds.h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-bounds.x, -bounds.y);
  if (layerIndex === 0) drawReferencesLayer(app, ctx);
  else drawPaintLayer(app, ctx, layerIndex);
  ctx.restore();
  return canvas;
}

// ---------------------------------------------------------------- quick export
export async function quickExport(app) {
  const isPng = getExportFormat() !== 'jpeg';
  const canvas = compositeDocumentToCanvas(app, { alpha: isPng, maxDim: 5000 });
  const mime = isPng ? 'image/png' : 'image/jpeg';
  const dataBase64 = isPng
    ? dataUrlBase64(canvas.toDataURL('image/png'))
    : dataUrlBase64(canvas.toDataURL('image/jpeg', 0.9));
  const ext = isPng ? 'png' : 'jpg';
  const filename = `Brute_${stamp()}.${ext}`;

  app._status?.(`EXPORTING ${filename}...`);
  app._showToolbarToast?.(`EXPORTING ${filename}...`);
  const res = await saveFileToDevice(app, { filename, dataBase64, mime }, { kind: 'picture' });
  app._showToolbarToast?.(res.native && !res.needsAccess ? `SAVED TO ${res.path}` : (res.needsAccess ? 'SAVED (APP STORAGE) - GRANT ALL FILES ACCESS' : `DOWNLOADED ${filename}`));
  if (res.native && !res.needsAccess) app._status?.(`SAVED TO ${res.path}`);
  else if (res.needsAccess) app._status?.(`SAVED (APP STORAGE) - GRANT "ALL FILES ACCESS" FOR PICTURES/BRUTE`);
  else app._status?.(`DOWNLOADED ${filename}`);
  return res;
}

// ---------------------------------------------------------------- PSD export
export async function exportPsd(app) {
  const eng = app.engine;
  if (eng?.flushPendingGpuCommits) eng.flushPendingGpuCommits();

  const MAX = 3000;
  const bounds = computeDocumentBounds(app);
  const scale = Math.min(1, MAX / Math.max(bounds.w, bounds.h));
  const outW = Math.max(1, Math.round(bounds.w * scale));
  const outH = Math.max(1, Math.round(bounds.h * scale));

  let writePsd;
  try {
    ({ writePsd } = await import('ag-psd'));
  } catch (err) {
    app._status?.('PSD EXPORT UNAVAILABLE');
    console.warn('ag-psd import failed', err);
    return { ok: false };
  }

  app._status?.('BUILDING PSD...');
  app._showToolbarToast?.('BUILDING PSD...');
  const order = eng.getLayerOrder ? eng.getLayerOrder() : Array.from({ length: LAYERS_COUNT }, (_, i) => i);
  const children = [];
  order.forEach((i) => {
    const ls = eng.layerSettings?.[i];
    const name = (i === 0) ? 'REFERENCE' : (ls?.name || `PAINT ${i}`);
    const canvas = renderSingleLayerCanvas(app, i, bounds, scale);
    children.push({
      name,
      canvas,
      opacity: (ls && ls.opacity !== undefined) ? ls.opacity : 1,
      hidden: !!(ls && ls.visible === false),
    });
  });

  const merged = compositeDocumentToCanvas(app, { alpha: false, maxDim: MAX });

  let buffer;
  try {
    buffer = writePsd({ width: outW, height: outH, canvas: merged, children });
  } catch (err) {
    app._status?.('PSD WRITE FAILED');
    console.warn('writePsd failed', err);
    return { ok: false };
  }

  const dataBase64 = arrayBufferToBase64(buffer);
  const filename = `Brute_${stamp()}.psd`;
  const res = await saveFileToDevice(app, {
    filename,
    dataBase64,
    mime: 'image/vnd.adobe.photoshop',
  }, { kind: 'document' });
  app._showToolbarToast?.(res.native && !res.needsAccess ? `PSD SAVED TO ${res.path}` : (res.needsAccess ? 'PSD SAVED (APP STORAGE) - GRANT ALL FILES ACCESS' : `DOWNLOADED ${filename}`));
  if (res.native && !res.needsAccess) app._status?.(`PSD SAVED TO ${res.path}`);
  else if (res.needsAccess) app._status?.('PSD SAVED (APP STORAGE) - GRANT "ALL FILES ACCESS"');
  else app._status?.(`DOWNLOADED ${filename}`);
  return res;
}
