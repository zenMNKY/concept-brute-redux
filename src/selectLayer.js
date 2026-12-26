// Select everything painted on the active layer, so the whole layer can be transformed.
export function selectLayerContent(engine) {
  const layer = engine.activeLayer;
  engine.flushPendingGpuCommits?.();
  const scale = engine.isStatic ? engine.dpiScale || 1 : 1;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  engine.chunks.forEach((chunk) => {
    const cv = chunk.canvases[layer];
    if (!cv?.width || chunk.isEmpty?.[layer]) return;
    const d = chunk.ctxs[layer].getImageData(0, 0, cv.width, cv.height).data;
    const ox = engine.isStatic ? -engine.staticWidth / 2 : chunk.cx * engine.chunkSize;
    const oy = engine.isStatic ? -engine.staticHeight / 2 : chunk.cy * engine.chunkSize;
    for (let y = 0; y < cv.height; y++) {
      for (let x = 0; x < cv.width; x++) {
        if (!d[(y * cv.width + x) * 4 + 3]) continue;
        const wx = ox + x / scale, wy = oy + y / scale;
        if (wx < x0) x0 = wx;
        if (wy < y0) y0 = wy;
        if (wx + 1 / scale > x1) x1 = wx + 1 / scale;
        if (wy + 1 / scale > y1) y1 = wy + 1 / scale;
      }
    }
  });
  if (x1 < x0) {
    engine.app?._showToolbarToast?.('This layer is empty');
    return false;
  }
  engine.activeSelectionPath = [{ type: 'add', points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] }];
  engine._wholeLayerSelection = true;
  return true;
}
