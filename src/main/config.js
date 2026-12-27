'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const SIZE_LIMITS = Object.freeze({
  minWidth: 220,
  maxWidth: 720,
  minVideoHeight: 96,
  maxVideoHeight: 460,
});

const DEFAULT_SHORTCUTS = Object.freeze({
  toggleMiniplayer: 'CommandOrControl+Shift+M',
  toggleMute: 'CommandOrControl+Alt+M',
  toggleDeafen: 'CommandOrControl+Alt+D',
  toggleCamera: 'CommandOrControl+Alt+V',
  toggleScreenShare: 'CommandOrControl+Alt+G',
  toggleVideoPanel: 'CommandOrControl+Alt+H',
  toggleOwnVideo: 'CommandOrControl+Alt+O',
  nextVideo: 'CommandOrControl+Alt+Right',
  disconnect: 'CommandOrControl+Alt+L',
});

const DEFAULT_CONFIG = Object.freeze({
  x: null,
  y: null,
  customWidth: null,
  customVideoHeight: null,
  opacity: 0.94,
  compact: false,
  autoShowOnCall: true,
  pinAllDesktops: true,
  alwaysOnTop: true,
  showVideo: true,
  hideOwnVideo: false,
  videoFit: 'cover',
  shortcuts: { ...DEFAULT_SHORTCUTS },
});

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

function clampOpacity(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_CONFIG.opacity;
  return Math.min(1, Math.max(0.3, Math.round(num * 100) / 100));
}

function clampCustomDimension(value, min, max) {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function sanitizeShortcuts(raw) {
  const out = { ...DEFAULT_SHORTCUTS };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(DEFAULT_SHORTCUTS)) {
    const val = raw[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0 && trimmed.length <= 64) {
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
    compact: Boolean(raw.compact),
    autoShowOnCall: raw.autoShowOnCall !== undefined ? Boolean(raw.autoShowOnCall) : true,
    pinAllDesktops: raw.pinAllDesktops !== undefined ? Boolean(raw.pinAllDesktops) : true,
    alwaysOnTop: raw.alwaysOnTop !== undefined ? Boolean(raw.alwaysOnTop) : true,
    showVideo: raw.showVideo !== undefined ? Boolean(raw.showVideo) : true,
    hideOwnVideo: Boolean(raw.hideOwnVideo),
    videoFit: raw.videoFit === 'contain' ? 'contain' : 'cover',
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

function saveConfig(partial, configPath = getConfigPath()) {
  const current = loadConfig(configPath);
  const nextShortcuts =
    partial && partial.shortcuts
      ? { ...current.shortcuts, ...partial.shortcuts }
      : current.shortcuts;
  const merged = sanitizeConfig({ ...current, ...partial, shortcuts: nextShortcuts });
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

module.exports = {
  SIZE_LIMITS,
  DEFAULT_SHORTCUTS,
  DEFAULT_CONFIG,
  getConfigDir,
  getConfigPath,
  clampOpacity,
  clampCustomDimension,
  sanitizeShortcuts,
  sanitizeConfig,
  loadConfig,
  saveConfig,
};
