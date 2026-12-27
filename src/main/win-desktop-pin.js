'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');

const PIN_SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'scripts', 'pin-window.ps1');
const VALID_HWND_RE = /^\d{1,20}$/;
const windowPinQueues = new WeakMap();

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
    if (typeof hwnd !== 'string' || !VALID_HWND_RE.test(hwnd)) {
      resolve({ ok: false, result: 'INVALID_HWND' });
      return;
    }
    if (action !== 'pin' && action !== 'unpin' && action !== 'status') {
      resolve({ ok: false, result: 'INVALID_ACTION' });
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

function setWindowPinnedAllDesktops(win, shouldPin = true) {
  if (!win || win.isDestroyed()) {
    return Promise.resolve({ ok: false, result: 'WINDOW_DESTROYED' });
  }

  try {
    win.setVisibleOnAllWorkspaces(shouldPin, { visibleOnFullScreen: true });
  } catch {
    // Ignore on platforms where unavailable
  }

  if (process.platform !== 'win32') {
    return Promise.resolve({ ok: true, result: 'ELECTRON_NATIVE' });
  }

  const hwnd = getWindowHwndDecimal(win);
  if (!hwnd || !VALID_HWND_RE.test(hwnd)) {
    return Promise.resolve({ ok: false, result: 'NO_HWND' });
  }

  // Coalesced per-window serial queue prevents racing powershell.exe spawns
  let state = windowPinQueues.get(win);
  if (!state) {
    state = { pendingAction: null, running: null, waiters: [] };
    windowPinQueues.set(win, state);
  }
  state.pendingAction = shouldPin ? 'pin' : 'unpin';

  return new Promise((resolve) => {
    state.waiters.push(resolve);
    if (state.running) return;

    const drain = async () => {
      let lastResult = { ok: false, result: 'EMPTY' };
      while (state.pendingAction !== null) {
        const action = state.pendingAction;
        const batchWaiters = state.waiters;
        state.pendingAction = null;
        state.waiters = [];

        lastResult = await runPinScript(hwnd, action);
        if (!lastResult.ok) {
          console.warn('[DiscordMiniplayer] Virtual desktop pin status:', lastResult.result);
        }
        for (const w of batchWaiters) {
          w(lastResult);
        }
      }
      state.running = null;
      if (state.pendingAction === null && state.waiters.length === 0) {
        windowPinQueues.delete(win);
      }
    };

    state.running = drain();
  });
}

module.exports = {
  PIN_SCRIPT_PATH,
  VALID_HWND_RE,
  getWindowHwndDecimal,
  setWindowPinnedAllDesktops,
};
