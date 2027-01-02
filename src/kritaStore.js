// Full-size tips and textures live in IndexedDB; brushes keep only a small record.
const mem = new Map();
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('brute_krita', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('img');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
export async function putImage(meta, px) {
  mem.set(meta.id, px);
  const db = await open();
  await new Promise((ok, no) => {
    const t = db.transaction('img', 'readwrite');
    t.objectStore('img').put(px, meta.id);
    t.oncomplete = ok;
    t.onerror = t.onabort = () => no(t.error);
  });
}
export function imagePixels(meta) {
  if (!meta) return null;
  // Brushes from the first version carry their tip inline.
  if (!mem.has(meta.id || meta) && meta.data) mem.set(meta, Uint8Array.from(atob(meta.data), (c) => c.charCodeAt(0)));
  return mem.get(meta.id || meta) || null;
}
open().then((db) => {
  const cursor = db.transaction('img').objectStore('img').openCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (c) { mem.set(c.key, c.value); c.continue(); } else window.dispatchEvent(new Event('krita-images'));
  };
}).catch(() => {});

export async function storeImage(source, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(source, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data;
  let grey = true, sum = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    if (Math.abs(px[i] - px[i + 1]) > 8 || Math.abs(px[i + 1] - px[i + 2]) > 8) grey = false;
    sum += (px[i] + px[i + 1] + px[i + 2]) / 765;
    n++;
  }
  let out = new Uint8Array(px.buffer);
  if (grey) {
    out = new Uint8Array(w * h * 2);
    for (let i = 0; i < w * h; i++) { out[i * 2] = px[i * 4]; out[i * 2 + 1] = px[i * 4 + 3]; }
  }
  const meta = { id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, w, h, n: grey ? 2 : 4, mean: n ? sum / n : 0.5 };
  await putImage(meta, out);
  return meta;
}

// PNG/JPEG, or GIMP .gbr tips and .pat patterns.
export async function decodeImage(name, bytes) {
  try {
    if (/\.(gbr|pat)$/i.test(name)) {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const head = v.getUint32(0), w = v.getUint32(8), h = v.getUint32(12), n = v.getUint32(16);
      const img = new ImageData(w, h);
      const mask = /\.gbr$/i.test(name) && n === 1;
      for (let i = 0; i < w * h; i++) {
        const p = head + i * n;
        const a = n === 4 ? bytes[p + 3] : n === 2 ? bytes[p + 1] : mask ? bytes[p] : 255;
        img.data.set(n >= 3 ? [bytes[p], bytes[p + 1], bytes[p + 2], a] : mask ? [0, 0, 0, a] : [bytes[p], bytes[p], bytes[p], a], i * 4);
      }
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').putImageData(img, 0, 0);
      return storeImage(c, w, h);
    }
    const bmp = await createImageBitmap(new Blob([bytes]));
    return storeImage(bmp, bmp.width, bmp.height);
  } catch (_) { return null; }
}
