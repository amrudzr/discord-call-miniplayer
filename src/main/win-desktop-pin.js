'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');

const PIN_SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'scripts', 'pin-window.ps1');

function getWindowHwndDecimal(win) {
  if (!win || win.isDestroyed()) return null;
  const buf = win.getNativeWindowHandle();
  if (!Buffer.isBuffer(buf)) return null;
  if (buf.length >= 8) {
    return buf.readBigUInt64LE(0).toString();
  }
  if (buf.length >= 4) {
    return String(buf.readUInt32LE(0));
  }
  return null;
}

function runPinScript(hwnd, action = 'pin') {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, result: 'UNSUPPORTED_PLATFORM' });
      return;
    }

    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        PIN_SCRIPT_PATH,
        '-Hwnd',
        hwnd,
        '-Action',
        action,
      ],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, result: `EXEC_ERROR:${err.message}` });
          return;
        }
        const out = String(stdout || '').trim();
        const ok = out === 'PINNED' || out === 'UNPINNED';
        resolve({ ok, result: out || 'EMPTY' });
      }
    );
  });
}

async function setWindowPinnedAllDesktops(win, shouldPin = true) {
  if (!win || win.isDestroyed()) return { ok: false, result: 'WINDOW_DESTROYED' };

  // Built-in Electron support (works on macOS/Linux; harmless no-op on Windows)
  try {
    win.setVisibleOnAllWorkspaces(shouldPin, { visibleOnFullScreen: true });
  } catch {
    // Ignore on platforms where unavailable
  }

  if (process.platform !== 'win32') {
    return { ok: true, result: 'ELECTRON_NATIVE' };
  }

  const hwnd = getWindowHwndDecimal(win);
  if (!hwnd) {
    return { ok: false, result: 'NO_HWND' };
  }

  const res = await runPinScript(hwnd, shouldPin ? 'pin' : 'unpin');
  if (!res.ok) {
    console.warn('[DiscordMiniplayer] Virtual desktop pin status:', res.result);
  }
  return res;
}

module.exports = {
  PIN_SCRIPT_PATH,
  getWindowHwndDecimal,
  setWindowPinnedAllDesktops,
};
