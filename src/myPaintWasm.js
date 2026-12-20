// Lazy loader for the libmypaint WASM module (built in CI by
// scripts/build-libmypaint-wasm.sh into dist/libmypaint.js/.wasm).
// When the module is unavailable (dev build, failed CI compile) every
// function resolves to null/0 and the app keeps using the JS mapping
// in myPaintBrushes.js — painting with MyPaint brushes never depends
// on this module loading.

let loadPromise = null;
let wasmModule = null;
let selfTestDone = false;

export function ensureMyPaintWasm() {
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = './libmypaint.js';
          s.onload = resolve;
          s.onerror = () => reject(new Error('libmypaint.js not found'));
          document.head.appendChild(s);
        });
        const factory = window.createMyPaintModule;
        if (!factory) return null;
        wasmModule = await factory({
          locateFile: (path) => (path.endsWith('.wasm') ? './libmypaint.wasm' : path)
        });
        return wasmModule;
      } catch (err) {
        console.warn('libmypaint WASM unavailable, using JS MyPaint mapping:', err);
        return null;
      }
    })();
  }
  return loadPromise;
}

// Serialize a parsed brush (myPaintBrushes.js format) into the
// libmypaint JSON brush format (version 3) for mypaint_brush_from_string.
export function brushToLibMyPaintJson(brush) {
  const settings = {};
  const src = (brush && brush.settings) || {};
  Object.keys(src).forEach((key) => {
    const s = src[key] || {};
    const inputs = {};
    const curves = s.curves || {};
    Object.keys(curves).forEach((inputName) => {
      inputs[inputName] = curves[inputName];
    });
    settings[key] = {
      base_value: Number.isFinite(s.value) ? s.value : 0,
      inputs
    };
  });
  return JSON.stringify({ version: 3, settings });
}

// One-time smoke test: drive the real libmypaint dynamics with a short
// synthetic stroke and log how many dabs it produced (console only).
export async function selfTestMyPaintWasm(brush) {
  if (selfTestDone) return 0;
  selfTestDone = true;
  const mod = await ensureMyPaintWasm();
  if (!mod) return 0;
  try {
    const brushNew = mod.cwrap('brute_brush_new', 'number', []);
    const brushFree = mod.cwrap('brute_brush_free', null, ['number']);
    const fromJson = mod.cwrap('brute_brush_from_json', 'number', ['number', 'string']);
    const fromDefaults = mod.cwrap('brute_brush_from_defaults', null, ['number']);
    const newStroke = mod.cwrap('brute_new_stroke', null, ['number']);
    const strokeTo = mod.cwrap('brute_stroke_to_2', 'number', ['number', 'number', 'number', 'number', 'number', 'number', 'number', 'number']);
    const dabCount = mod.cwrap('brute_dab_count', 'number', []);

    const handle = brushNew();
    if (!handle) return 0;
    let ok = 0;
    if (brush) ok = fromJson(handle, brushToLibMyPaintJson(brush));
    if (!ok) fromDefaults(handle);
    newStroke(handle);
    let total = 0;
    for (let i = 0; i <= 10; i++) {
      total = strokeTo(handle, i * 10, 0, 0.8, 0, 0, 0.016, 0);
    }
    brushFree(handle);
    console.info(`[MyPaint] libmypaint WASM ready, synthetic stroke produced ${total} dabs (pigment via paint_mode)`);
    return total;
  } catch (err) {
    console.warn('libmypaint WASM self-test failed:', err);
    return 0;
  }
}
