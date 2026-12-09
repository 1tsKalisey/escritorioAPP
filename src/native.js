// Llamadas a user32 para mantener la capa de grupos visible al ir al escritorio (Win+D o clic en el fondo).
let api = null;
try {
  const koffi = require('koffi');
  const u = koffi.load('user32.dll');
  api = {
    GetForegroundWindow: u.func('intptr_t __stdcall GetForegroundWindow()'),
    GetClassNameW: u.func('int __stdcall GetClassNameW(intptr_t hWnd, void *buf, int max)'),
    SetWindowPos: u.func('bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
  };
} catch (e) {
  console.warn('[native] koffi no disponible:', e.message);
}

const buf = Buffer.alloc(512);
const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_SHOWWINDOW = 0x40;

function foregroundIsDesktop() {
  if (!api) return false;
  const h = api.GetForegroundWindow();
  if (!h) return false;
  const n = api.GetClassNameW(h, buf, 256);
  const cls = buf.toString('utf16le', 0, n * 2);
  return cls === 'Progman' || cls === 'WorkerW';
}

function hwndOf(win) {
  const b = win.getNativeWindowHandle();
  return b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0));
}

// Sube la ventana sin activarla (no roba el foco).
function raise(win) {
  if (!api) return;
  api.SetWindowPos(hwndOf(win), 0, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
}

module.exports = { available: !!api, foregroundIsDesktop, raise };
