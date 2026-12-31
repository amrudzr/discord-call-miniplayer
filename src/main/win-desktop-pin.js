'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { getConfigDir } = require('./config');

const PIN_SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'scripts', 'pin-window.ps1');
const VALID_HWND_RE = /^\d{1,20}$/;
const VALID_ACTIONS = new Set(['pin', 'unpin', 'status']);
const windowPinQueues = new WeakMap();

let cachedHelperPath = null;
let compileDisabled = false;
let compilePromise = null;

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

function extractCSharpSource(ps1Content) {
  if (typeof ps1Content !== 'string') return '';
  const match = /\$source\s*=\s*@"\r?\n([\s\S]*?)\r?\n"@/.exec(ps1Content);
  return match ? match[1].trim() : '';
}

function buildPinHelperHash(csSource) {
  return crypto.createHash('sha256').update(csSource, 'utf8').digest('hex').slice(0, 8);
}

function findCscCompiler() {
  if (process.platform !== 'win32') return null;
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function getPinHelperBinaryPath(csSource, binDir = path.join(getConfigDir(), 'bin')) {
  const hash = buildPinHelperHash(csSource);
  return path.join(binDir, `pin-helper-${hash}.exe`);
}

function cleanupOldBinaries(binDir, keepFileName) {
  try {
    const entries = fs.readdirSync(binDir);
    for (const name of entries) {
      if (name !== keepFileName && /^pin-helper-[a-f0-9]+\.exe$/i.test(name)) {
        try {
          fs.unlinkSync(path.join(binDir, name));
        } catch {
          // ignore locked/old file
        }
      }
    }
  } catch {
    // ignore
  }
}

function compileCSharpToExe(cscPath, csSource, outExePath) {
  return new Promise((resolve) => {
    const binDir = path.dirname(outExePath);
    try {
      fs.mkdirSync(binDir, { recursive: true });
    } catch {
      resolve(null);
      return;
    }

    const nonce = `${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    const tmpCsPath = path.join(binDir, `pin-helper-${nonce}.tmp.cs`);
    const tmpExePath = path.join(binDir, `pin-helper-${nonce}.tmp.exe`);

    const cleanupTemps = () => {
      for (const f of [tmpCsPath, tmpExePath]) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    };

    try {
      fs.writeFileSync(tmpCsPath, csSource, 'utf8');
    } catch {
      cleanupTemps();
      resolve(null);
      return;
    }

    execFile(
      cscPath,
      ['/nologo', '/target:exe', '/optimize+', `/out:${tmpExePath}`, tmpCsPath],
      { timeout: 15000, windowsHide: true },
      (err) => {
        if (err || !fs.existsSync(tmpExePath)) {
          cleanupTemps();
          resolve(null);
          return;
        }
        try {
          if (fs.existsSync(outExePath)) {
            cleanupTemps();
          } else {
            fs.renameSync(tmpExePath, outExePath);
            cleanupTemps();
          }
          cleanupOldBinaries(binDir, path.basename(outExePath));
          resolve(outExePath);
        } catch {
          cleanupTemps();
          resolve(fs.existsSync(outExePath) ? outExePath : null);
        }
      }
    );
  });
}

function ensureCompiledPinHelper({
  binDir = path.join(getConfigDir(), 'bin'),
  scriptPath = PIN_SCRIPT_PATH,
  bypassCache = false,
} = {}) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  if (!bypassCache && cachedHelperPath && fs.existsSync(cachedHelperPath)) {
    return Promise.resolve(cachedHelperPath);
  }
  if (!bypassCache && compileDisabled) return Promise.resolve(null);
  if (!bypassCache && compilePromise) return compilePromise;

  const job = (async () => {
    let ps1Content;
    try {
      ps1Content = await fs.promises.readFile(scriptPath, 'utf8');
    } catch {
      return null;
    }
    const csSource = extractCSharpSource(ps1Content);
    if (!csSource) return null;

    const targetExe = getPinHelperBinaryPath(csSource, binDir);
    if (fs.existsSync(targetExe)) {
      if (!bypassCache) cachedHelperPath = targetExe;
      return targetExe;
    }

    const cscPath = findCscCompiler();
    if (!cscPath) {
      if (!bypassCache) compileDisabled = true;
      return null;
    }

    const compiled = await compileCSharpToExe(cscPath, csSource, targetExe);
    if (!bypassCache) {
      if (compiled) cachedHelperPath = compiled;
      else compileDisabled = true;
    }
    return compiled;
  })();

  if (!bypassCache) {
    compilePromise = job.finally(() => {
      compilePromise = null;
    });
    return compilePromise;
  }
  return job;
}

function runExecutable(exePath, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(exePath, args, { timeout, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve({ ok: false, execFailed: true, result: `EXEC_ERROR:${err.message}` });
        return;
      }
      const out = String(stdout || '').trim();
      const ok = out === 'PINNED' || out === 'UNPINNED';
      resolve({ ok, execFailed: false, result: out || 'EMPTY' });
    });
  });
}

function runPinScript(hwnd, action = 'pin') {
  if (process.platform !== 'win32') {
    return Promise.resolve({ ok: false, result: 'UNSUPPORTED_PLATFORM' });
  }
  if (typeof hwnd !== 'string' || !VALID_HWND_RE.test(hwnd)) {
    return Promise.resolve({ ok: false, result: 'INVALID_HWND' });
  }
  if (!VALID_ACTIONS.has(action)) {
    return Promise.resolve({ ok: false, result: 'INVALID_ACTION' });
  }

  return runExecutable('powershell.exe', [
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
  ]);
}

async function runPinAction(hwnd, action = 'pin') {
  if (process.platform !== 'win32') {
    return { ok: false, result: 'UNSUPPORTED_PLATFORM' };
  }
  if (typeof hwnd !== 'string' || !VALID_HWND_RE.test(hwnd)) {
    return { ok: false, result: 'INVALID_HWND' };
  }
  if (!VALID_ACTIONS.has(action)) {
    return { ok: false, result: 'INVALID_ACTION' };
  }

  const helperExe = await ensureCompiledPinHelper();
  if (helperExe) {
    const res = await runExecutable(helperExe, [hwnd, action], 5000);
    if (!res.execFailed) {
      return { ok: res.ok, result: res.result };
    }
    // Cached binary may have been removed or blocked; fall back to PowerShell
    cachedHelperPath = null;
  }

  const fallback = await runPinScript(hwnd, action);
  return { ok: fallback.ok, result: fallback.result };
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

  // Coalesced per-window serial queue prevents racing native helper spawns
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

        lastResult = await runPinAction(hwnd, action);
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
  extractCSharpSource,
  buildPinHelperHash,
  findCscCompiler,
  getPinHelperBinaryPath,
  ensureCompiledPinHelper,
  setWindowPinnedAllDesktops,
};
