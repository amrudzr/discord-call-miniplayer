'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { isValidAccelerator } = require('../shared/ipc-contract');
const { SIZE_LIMITS, clampCustomDimension } = require('./window-geometry');

const DEFAULT_SHORTCUTS = Object.freeze({
  toggleMiniplayer: 'CommandOrControl+Shift+M',
  toggleMute: 'CommandOrControl+Alt+M',
  toggleDeafen: 'CommandOrControl+Alt+D',
  toggleCamera: 'CommandOrControl+Alt+V',
  toggleScreenShare: 'CommandOrControl+Alt+G',
  toggleVideoPanel: 'CommandOrControl+Alt+H',
  nextVideo: 'CommandOrControl+Alt+Right',
  disconnect: 'CommandOrControl+Alt+L',
});

const DEFAULT_CONFIG = Object.freeze({
  x: null,
  y: null,
  customWidth: null,
  customVideoHeight: null,
  opacity: 1,
  autoShowOnCall: true,
  pinAllDesktops: true,
  alwaysOnTop: true,
  showVideo: true,
  shortcuts: { ...DEFAULT_SHORTCUTS },
});

// Declarative schema for future feature settings (ARCH-02)
const CONFIG_SCHEMA = Object.freeze({
  opacity: (v) => clampOpacity(v),
  autoShowOnCall: (v) => Boolean(v),
  pinAllDesktops: (v) => Boolean(v),
  alwaysOnTop: (v) => Boolean(v),
  showVideo: (v) => Boolean(v),
});

function sanitizeConfigSetting(key, value) {
  if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(CONFIG_SCHEMA, key)) {
    return { ok: false, value: undefined };
  }
  return { ok: true, value: CONFIG_SCHEMA[key](value) };
}

const asyncWriteQueues = new Map();

function getConfigDir(appDataOverride) {
  const base =
    appDataOverride ||
    process.env.APPDATA ||
    path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(base, 'discord-call-miniplayer');
}

function getConfigPath(appDataOverride) {
  return path.join(getConfigDir(appDataOverride), 'config.json');
}

function getReloadTriggerPath(appDataOverride) {
  return path.join(getConfigDir(appDataOverride), '.reload-trigger');
}

function getSupervisorStatePath(appDataOverride) {
  return path.join(getConfigDir(appDataOverride), '.supervisor-state.json');
}

function clampOpacity(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_CONFIG.opacity;
  return Math.min(1, Math.max(0.3, Math.round(num * 100) / 100));
}

function sanitizeShortcuts(raw) {
  const out = { ...DEFAULT_SHORTCUTS };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(DEFAULT_SHORTCUTS)) {
    const val = raw[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (isValidAccelerator(trimmed)) {
        out[key] = trimmed;
      }
    }
  }
  return out;
}

function sanitizeConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CONFIG, shortcuts: { ...DEFAULT_SHORTCUTS } };
  }
  return {
    x: Number.isFinite(raw.x) ? Math.round(raw.x) : null,
    y: Number.isFinite(raw.y) ? Math.round(raw.y) : null,
    customWidth: clampCustomDimension(
      raw.customWidth,
      SIZE_LIMITS.minWidth,
      SIZE_LIMITS.maxWidth
    ),
    customVideoHeight: clampCustomDimension(
      raw.customVideoHeight,
      SIZE_LIMITS.minVideoHeight,
      SIZE_LIMITS.maxVideoHeight
    ),
    opacity: clampOpacity(raw.opacity),
    autoShowOnCall: raw.autoShowOnCall !== undefined ? Boolean(raw.autoShowOnCall) : true,
    pinAllDesktops: raw.pinAllDesktops !== undefined ? Boolean(raw.pinAllDesktops) : true,
    alwaysOnTop: raw.alwaysOnTop !== undefined ? Boolean(raw.alwaysOnTop) : true,
    showVideo: raw.showVideo !== undefined ? Boolean(raw.showVideo) : true,
    shortcuts: sanitizeShortcuts(raw.shortcuts),
  };
}

function loadConfig(configPath = getConfigPath()) {
  try {
    if (!fs.existsSync(configPath)) {
      return sanitizeConfig(null);
    }
    const raw = fs.readFileSync(configPath, 'utf8');
    return sanitizeConfig(JSON.parse(raw));
  } catch {
    return sanitizeConfig(null);
  }
}

function makeTempPath(filePath) {
  return `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
}

function atomicWriteSync(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = makeTempPath(filePath);
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.writeFileSync(filePath, content, 'utf8');
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
}

async function atomicWriteAsync(filePath, content) {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpPath = makeTempPath(filePath);
  await fs.promises.writeFile(tmpPath, content, 'utf8');
  try {
    await fs.promises.rename(tmpPath, filePath);
  } catch {
    await fs.promises.writeFile(filePath, content, 'utf8');
    try {
      await fs.promises.unlink(tmpPath);
    } catch {
      // ignore
    }
  }
}

function saveConfigSnapshot(snapshot, configPath = getConfigPath()) {
  const sanitized = sanitizeConfig(snapshot);
  atomicWriteSync(configPath, JSON.stringify(sanitized, null, 2));
  return sanitized;
}

function saveConfig(partial, configPath = getConfigPath()) {
  const current = loadConfig(configPath);
  const nextShortcuts =
    partial && partial.shortcuts
      ? { ...current.shortcuts, ...partial.shortcuts }
      : current.shortcuts;
  const merged = sanitizeConfig({ ...current, ...partial, shortcuts: nextShortcuts });
  atomicWriteSync(configPath, JSON.stringify(merged, null, 2));
  return merged;
}

function saveConfigAsync(snapshot, configPath = getConfigPath()) {
  const sanitized = sanitizeConfig(snapshot);
  const serialized = JSON.stringify(sanitized, null, 2);

  let state = asyncWriteQueues.get(configPath);
  if (!state) {
    state = { pendingContent: null, running: null, waiters: [] };
    asyncWriteQueues.set(configPath, state);
  }

  state.pendingContent = serialized;

  return new Promise((resolve, reject) => {
    state.waiters.push({ resolve, reject, sanitized });
    if (state.running) return;

    const drain = async () => {
      while (state.pendingContent !== null) {
        const content = state.pendingContent;
        const batchWaiters = state.waiters;
        state.pendingContent = null;
        state.waiters = [];
        try {
          await atomicWriteAsync(configPath, content);
          for (const w of batchWaiters) w.resolve(w.sanitized);
        } catch (err) {
          for (const w of batchWaiters) w.reject(err);
        }
      }
      state.running = null;
      if (state.pendingContent === null && state.waiters.length === 0) {
        asyncWriteQueues.delete(configPath);
      }
    };

    state.running = drain();
  });
}

module.exports = {
  SIZE_LIMITS,
  DEFAULT_SHORTCUTS,
  DEFAULT_CONFIG,
  CONFIG_SCHEMA,
  getConfigDir,
  getConfigPath,
  getReloadTriggerPath,
  getSupervisorStatePath,
  clampOpacity,
  clampCustomDimension,
  sanitizeShortcuts,
  sanitizeConfig,
  sanitizeConfigSetting,
  loadConfig,
  saveConfig,
  saveConfigSnapshot,
  saveConfigAsync,
};
