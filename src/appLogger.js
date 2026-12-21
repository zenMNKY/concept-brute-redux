// Detailed diagnostic log: captures console + errors into a ring buffer
// and writes it to Documents/Brute/brute-log-<timestamp>.txt on demand
// (Settings -> PERF -> SAVE LOG FILE) or automatically when the app is
// hidden. Also records main-thread freeze gaps > 1.5s.

const lines = [];
let installed = false;
let extraProvider = null;
let lastSaveAt = 0;
const ORIG = {};

function fmtVal(v) {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return v.stack || v.message || String(v);
  try { return JSON.stringify(v); } catch (_) { return String(v); }
}

function push(level, args) {
  try {
    const msg = Array.prototype.map.call(args, fmtVal).join(' ');
    lines.push(`[${new Date().toISOString()}] ${level} ${msg}`);
    if (lines.length > 4000) lines.splice(0, 1000);
  } catch (_) {}
}

export function logEvent(level, ...args) {
  push(level, args);
}

export function setLogExtraProvider(fn) {
  extraProvider = fn;
}

export function initAppLogger() {
  if (installed) return;
  installed = true;
  try {
    ORIG.log = console.log.bind(console);
    ORIG.info = console.info.bind(console);
    ORIG.warn = console.warn.bind(console);
    ORIG.error = console.error.bind(console);
    console.log = (...a) => { push('LOG', a); ORIG.log(...a); };
    console.info = (...a) => { push('INFO', a); ORIG.info(...a); };
    console.warn = (...a) => { push('WARN', a); ORIG.warn(...a); };
    console.error = (...a) => { push('ERROR', a); ORIG.error(...a); };
  } catch (_) {}
  try {
    window.addEventListener('error', (e) => {
      push('WINDOW-ERROR', [`${e.message || 'unknown'} @ ${e.filename || '?'}:${e.lineno || '?'}:${e.colno || '?'}`]);
    });
    window.addEventListener('unhandledrejection', (e) => {
      push('UNHANDLED', [e.reason?.stack || e.reason]);
    });
  } catch (_) {}
  // Freeze watchdog: a gap in this interval means the main thread was blocked.
  try {
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      const gap = now - last;
      last = now;
      if (gap > 1500) push('FREEZE-GAP', [`main thread blocked ~${Math.round(gap)}ms`]);
    }, 500);
  } catch (_) {}
  push('INFO', ['logger init', navigator.userAgent]);
}

export function getAppLogText() {
  const header = [
    `Concept Brute detailed log — ${new Date().toISOString()}`,
    `UA: ${navigator.userAgent}`,
    `screen: ${screen.width}x${screen.height} dpr=${window.devicePixelRatio || 1}`,
    `viewport: ${window.innerWidth}x${window.innerHeight}`
  ];
  if (extraProvider) {
    try { header.push(`STATE: ${JSON.stringify(extraProvider())}`); } catch (_) {}
  }
  header.push('---');
  return header.join('\n') + '\n' + lines.join('\n');
}

export async function saveAppLogFile(app, { force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastSaveAt < 30000) return null;
  lastSaveAt = now;
  try {
    const text = getAppLogText();
    const ts = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const filename = `brute-log-${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}-${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}.txt`;
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode(...bytes.subarray(i, i + CH));
    }
    const dataBase64 = btoa(bin);
    const { saveFileToDevice } = await import('./exportManager.js');
    const result = await saveFileToDevice(app, { filename, dataBase64, mime: 'text/plain' }, { kind: 'document' });
    push('INFO', [`log saved: ${result?.path || filename}`]);
    return result;
  } catch (err) {
    push('ERROR', ['log save failed', err?.message || err]);
    return null;
  }
}
