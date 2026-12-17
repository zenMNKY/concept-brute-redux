// Export pipeline: quick PNG/JPEG export (to the device Pictures folder so
// it shows up in the Android gallery), layered .psd export (ag-psd), and a
// device-save helper backed by @capacitor/filesystem (with a browser
// download fallback for web/desktop).
import { LAYERS_COUNT } from './constants.js';

// ---------------------------------------------------------------- settings
export const EXPORT_FORMAT_KEY = 'brute_export_format'; // 'png' | 'jpeg' | 'psd'

export function getExportFormat() {
  try {
    const v = localStorage.getItem(EXPORT_FORMAT_KEY);
    if (v === 'png' || v === 'jpeg' || v === 'psd') return v;
  } catch (_) {}
  return 'png';
}

export function setExportFormat(fmt) {
  const v = (fmt === 'jpeg' || fmt === 'psd') ? fmt : 'png';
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

// Save a base64 payload to the device.
//  - toPictures: true  -> try the shared Pictures folder first (gallery),
//                         then the Brute folder.
//  - toPictures: false -> Brute folder (Documents/Brute, then shared/Brute).
// Falls back to a normal browser download when Capacitor is unavailable.
export async function saveFileToDevice(app, { filename, dataBase64, mime }, { toPictures = false } = {}) {
  const fs = await getFilesystemModule();
  if (fs && fs.Filesystem) {
    const { Filesystem, Directory } = fs;
    const attempts = [];
    if (toPictures) {
      // Shared Pictures folder -> /storage/emulated/0/Pictures (gallery)
      if (Directory.ExternalStorage !== undefined) {
        attempts.push({ dir: Directory.ExternalStorage, sub: 'Pictures' });
      }
      if (Directory.Pictures !== undefined) {
        attempts.push({ dir: Directory.Pictures, sub: '' });
      }
    }
    if (Directory.Documents !== undefined) attempts.push({ dir: Directory.Documents, sub: 'Brute' });
    if (Directory.ExternalStorage !== undefined) attempts.push({ dir: Directory.ExternalStorage, sub: 'Brute' });
    if (Directory.External !== undefined) attempts.push({ dir: Directory.External, sub: 'Brute' });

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
        return { ok: true, native: true, path: uri };
      } catch (_) { /* try next location */ }
    }
  }
  const dataUrl = `data:${mime};base64,${dataBase64}`;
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
  // Solid canvas colour
  ctx.fillStyle = eng.canvasBg || '#ffffff';
  ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);

  // Surface texture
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

  // Grid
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

// Composite the whole document (all visible layers, references, background)
// into a fresh canvas. When alpha is true the background is left transparent
// (used for PNG); otherwise the canvas background/texture/grid is drawn.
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

// Render a single layer (or the reference layer for index 0) on its own
// transparent canvas of the document size - used for layered PSD export.
function renderSingleLayerCanvas(app, layerIndex, bounds, scale) {
  const eng = app.engine;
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
  const fmt = getExportFormat();
  if (fmt === 'psd') return exportPsd(app);

  const isPng = fmt === 'png';
  const canvas = compositeDocumentToCanvas(app, { alpha: isPng, maxDim: 5000 });
  const mime = isPng ? 'image/png' : 'image/jpeg';
  const dataBase64 = isPng
    ? dataUrlBase64(canvas.toDataURL('image/png'))
    : dataUrlBase64(canvas.toDataURL('image/jpeg', 0.9));
  const ext = isPng ? 'png' : 'jpg';
  const filename = `Brute_${stamp()}.${ext}`;

  app._status?.(`EXPORTING ${filename}...`);
  const res = await saveFileToDevice(app, { filename, dataBase64, mime }, { toPictures: true });
  if (res.native) app._status?.(`SAVED TO ${res.path}`);
  else app._status?.(`DOWNLOADED ${filename}`);
  return res;
}

// ---------------------------------------------------------------- PSD export
export async function exportPsd(app) {
  const eng = app.engine;
  if (eng?.flushPendingGpuCommits) eng.flushPendingGpuCommits();

  // ag-psd keeps every layer in memory; cap the long edge to stay safe on phones.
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
  }, { toPictures: false });
  if (res.native) app._status?.(`PSD SAVED TO ${res.path}`);
  else app._status?.(`DOWNLOADED ${filename}`);
  return res;
}
