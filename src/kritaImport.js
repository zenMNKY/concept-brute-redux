import { decodeImage } from './kritaStore.js';
import { OPTIONS } from './kritaOptions.js';
// Reads Krita .kpp presets and brush tips. No Krita code or libraries.
const ENGINES = { paintbrush: 'pixel', colorsmudge: 'smudge', sketchbrush: 'sketch', experimentbrush: 'experimental' };
const MODES = ['mask', 'image', 'lightness', 'lightness'];
const base = (n) => String(n || '').split(/[\\/]/).pop().toLowerCase();
const latin = (b) => new TextDecoder('latin1').decode(b);
const inflate = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

async function pngText(bytes) {
  const out = {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 12 <= bytes.length;) {
    const len = view.getUint32(at);
    const type = latin(bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + len);
    at += 12 + len;
    if (!['tEXt', 'zTXt', 'iTXt'].includes(type)) continue;
    let i = data.indexOf(0);
    const key = latin(data.subarray(0, i));
    let body = data.subarray(i + 1);
    if (type === 'zTXt') body = await inflate(body.subarray(1));
    if (type === 'iTXt') {
      const packed = body[0];
      let j = body.indexOf(0, 2);
      j = body.indexOf(0, j + 1);
      body = body.subarray(j + 1);
      if (packed) body = await inflate(body);
    }
    out[key] = new TextDecoder().decode(body);
  }
  return out;
}

const brushShell = (name, group, diameter, krita) => ({
  id: `krita_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
  name: name.slice(0, 24),
  group,
  settings: { radius_logarithmic: { value: Math.log(Math.max(2, diameter) / 2), curves: {} } },
  krita,
});
const DEFAULTS = { engine: 'pixel', mode: 'mask', spacing: 0.1, opacity: 1, flow: 1, angle: 0, ratio: 1, hardness: 0.8,
  strength: 1, contrast: 0, brightness: 0, neutral: 0.5, smudge: 0.5, colorRate: 0.5, density: 0.3, line: 1 };

async function parsePreset(bytes, fileName, tips) {
  const xml = (await pngText(bytes)).preset;
  if (!xml) return null;
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const root = doc.documentElement;
  const engine = ENGINES[root.getAttribute('paintopid')];
  if (!engine) return { skipped: true };
  const p = {};
  root.querySelectorAll('param').forEach((e) => { p[e.getAttribute('name')] = e.textContent.trim(); });
  const num = (k, d) => (Number.isFinite(parseFloat(p[k])) ? parseFloat(p[k]) : d);
  const def = p.brush_definition ? new DOMParser().parseFromString(p.brush_definition, 'text/xml').documentElement : null;
  const mask = def?.querySelector('MaskGenerator');
  const attr = (el, k, d) => (el && Number.isFinite(parseFloat(el.getAttribute(k))) ? parseFloat(el.getAttribute(k)) : d);

  let tip = null, missing = false;
  const xmlOf = (text) => (text ? new DOMParser().parseFromString(text, 'text/xml').documentElement : null);
  const points = (el) => {
    const text = el?.querySelector(':scope > curve')?.textContent;
    return text ? text.split(';').filter(Boolean).map((q) => q.split(',').map(Number)) : [[0, 0], [1, 1]];
  };
  const option = (key) => {
    const id = key === 'TextureStrength' ? 'Texture/Strength/' : key;
    const root = xmlOf(p[`${id}Sensor`]);
    let list = root ? [...root.querySelectorAll('ChildSensor')] : [];
    if (root && !list.length) list = [root];
    return {
      on: p[`Pressure${id}`] === 'true',
      value: num(`${id}Value`, 1),
      useCurve: p[`${id}UseCurve`] !== 'false',
      sensors: list.map((el) => ({ id: el.getAttribute('id'), curve: points(el) })),
    };
  };
  // An image named by the preset: picked alongside it, embedded, or inline.
  const image = async (name, inline) => {
    let data = name && tips.get(base(name));
    const res = [...root.querySelectorAll('resource')].find((r) => base(r.getAttribute('filename') || r.getAttribute('name')) === base(name));
    const text = inline || res?.textContent;
    if (!data && text) {
      try { data = Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0)); } catch (_) {}
    }
    // Inline patterns are PNG whatever their file was called.
    return data ? decodeImage(data[0] === 0x89 ? 'x.png' : name, data) : null;
  };

  const file = def?.getAttribute('filename');
  if (file) {
    tip = await image(file);
    missing = !tip;
  }
  let texture = null;
  if (p['Texture/Pattern/Enabled'] === 'true') {
    const meta = await image(p['Texture/Pattern/PatternFileName'] || p['Texture/Pattern/Name'] || 'x.png', p['Texture/Pattern/Pattern']);
    if (meta) {
      texture = { image: meta, on: true, scale: num('Texture/Pattern/Scale', 1), mode: ['multiply', 'subtract', 'lightness'][num('Texture/Pattern/TexturingMode', 0)] || 'multiply',
        invert: p['Texture/Pattern/Invert'] === 'true' };
    } else missing = true;
  }
  let dual = null;
  if (p['MaskingBrush/Enabled'] === 'true') {
    const d2 = xmlOf(p['MaskingBrush/Preset/brush_definition']);
    const m2 = d2?.querySelector('MaskGenerator');
    const f2 = d2?.getAttribute('filename');
    const t2 = f2 ? await image(f2) : null;
    if (f2 && !t2) missing = true;
    dual = { tip: t2, op: p['MaskingBrush/MaskingCompositeOp'] || 'multiply', size: num('MaskingBrush/MasterSizeCoeff', 1),
      spacing: attr(d2, 'spacing', 0.1), hardness: 1 - attr(m2, 'hfade', 0.2) };
  }
  const diameter = attr(mask, 'diameter', tip ? Math.max(tip.w, tip.h) * attr(def, 'scale', 1) : num('Sketch/size', 40));
  const mode = tip ? MODES[attr(def, 'brushApplication', def?.getAttribute('ColorAsMask') === '0' ? 1 : 0)] || 'mask' : 'mask';
  const krita = {
    ...DEFAULTS,
    engine,
    tip,
    mode,
    spacing: Math.max(0.02, attr(def, 'spacing', 0.1) * num('SpacingValue', 1)),
    opacity: 1,
    flow: 1,
    angle: (attr(def, 'angle', 0) * 180) / Math.PI,
    ratio: attr(mask, 'ratio', 1),
    hardness: (attr(mask, 'hfade', 0.2) > 0 ? 1 - attr(mask, 'hfade', 0.2) : 1),
    contrast: attr(def, 'ContrastAdjustment', 0),
    brightness: attr(def, 'BrightnessAdjustment', 0),
    neutral: def?.getAttribute('AutoAdjustMidPoint') === '1' && tip ? tip.mean : attr(def, 'AdjustmentMidPoint', 127) / 255,
    strength: 1,
    smudge: num('SmudgeRateValue', 0.5),
    colorRate: num('ColorRateValue', 0.5),
    density: num('Sketch/probability', 30) / 100,
    line: num('Sketch/lineWidth', 1),
    texture,
    dual,
    scatterX: p['Scattering/AxisX'] !== 'false',
    scatterY: p['Scattering/AxisY'] !== 'false',
    mirrorH: p.HorizontalMirrorEnabled === 'true',
    mirrorV: p.VerticalMirrorEnabled === 'true',
    options: Object.fromEntries(OPTIONS.map((key) => [key, option(key)])),
    // Everything else in the preset is kept so it can be looked at.
    raw: Object.fromEntries(Object.entries(p).filter(([, v]) => v.length < 200)),
  };
  const name = (root.getAttribute('name') || fileName).replace(/\.kpp$/i, '');
  return { brush: brushShell(name, `KRITA ${engine.toUpperCase()}`, diameter, krita), missing };
}

// files: File list. unzip: the app's zip reader. Returns brushes and counts.
export async function importKrita(files, unzip) {
  const entries = [];
  for (const f of files) {
    if (/\.bundle$/i.test(f.name)) entries.push(...await unzip(await f.arrayBuffer()));
    else if (/\.(kpp|gbr|png)$/i.test(f.name)) entries.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  const presets = entries.filter((e) => /\.kpp$/i.test(e.name));
  const tips = new Map(entries.filter((e) => /\.(gbr|png|pat)$/i.test(e.name)).map((e) => [base(e.name), e.bytes]));
  const out = { brushes: [], ignored: 0, missing: 0 };
  for (const e of presets) {
    const res = await parsePreset(e.bytes, base(e.name), tips).catch(() => null);
    if (!res || res.skipped) { out.ignored++; continue; }
    if (res.missing) out.missing++;
    const thumb = await createImageBitmap(new Blob([e.bytes])).then((bmp) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      c.getContext('2d').drawImage(bmp, 0, 0, 64, 64);
      return c.toDataURL('image/png');
    }).catch(() => null);
    if (thumb) res.brush.thumbnail = thumb;
    out.brushes.push(res.brush);
  }
  // Tips picked on their own become lightness-map (impasto) brushes.
  const loose = files.length && [...files].every((f) => /\.(gbr|png|pat)$/i.test(f.name));
  if (loose) {
    for (const e of entries) {
      const tip = await decodeImage(e.name, e.bytes);
      if (tip) out.brushes.push(brushShell(base(e.name).replace(/\.\w+$/, ''), 'KRITA TIPS', Math.max(tip.w, tip.h), { ...DEFAULTS, tip, mode: 'lightness', neutral: tip.mean, options: { Size: { on: true, value: 1, useCurve: true, sensors: [{ id: 'pressure', curve: [[0, 0], [1, 1]] }] } } }));
    }
  }
  return out;
}
