'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SIZE_LIMITS,
  DEFAULT_SHORTCUTS,
  DEFAULT_CONFIG,
  clampOpacity,
  clampCustomDimension,
  sanitizeShortcuts,
  sanitizeConfig,
  loadConfig,
  saveConfig,
  saveConfigSnapshot,
  saveConfigAsync,
} = require('../src/main/config');

test('clampOpacity clamps values to [0.3, 1.0]', () => {
  assert.equal(clampOpacity(0.1), 0.3);
  assert.equal(clampOpacity(1.5), 1);
  assert.equal(clampOpacity(0.754), 0.75);
  assert.equal(clampOpacity(NaN), DEFAULT_CONFIG.opacity);
});

test('sanitizeShortcuts preserves valid modified combos and rejects single keys or unknown keys', () => {
  const result = sanitizeShortcuts({
    toggleMute: 'CommandOrControl+Shift+U',
    toggleCamera: '',
    toggleDeafen: 'A',
    toggleScreenShare: 'Space',
    toggleOwnVideo: 'CommandOrControl+Alt+O',
    unknownKey: 'CommandOrControl+Z',
  });
  assert.equal(result.toggleMute, 'CommandOrControl+Shift+U');
  assert.equal(result.toggleCamera, DEFAULT_SHORTCUTS.toggleCamera);
  assert.equal(result.toggleDeafen, DEFAULT_SHORTCUTS.toggleDeafen);
  assert.equal(result.toggleScreenShare, DEFAULT_SHORTCUTS.toggleScreenShare);
  assert.equal('toggleOwnVideo' in result, false);
  assert.equal('unknownKey' in result, false);
});

test('clampCustomDimension enforces min/max bounds and preserves null', () => {
  assert.equal(clampCustomDimension(null, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), null);
  assert.equal(clampCustomDimension('bad', SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), null);
  assert.equal(clampCustomDimension(120, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), SIZE_LIMITS.minWidth);
  assert.equal(clampCustomDimension(999, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), SIZE_LIMITS.maxWidth);
  assert.equal(clampCustomDimension(420.4, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), 420);
});

test('sanitizeConfig applies defaults and ignores legacy removed fields', () => {
  const cfg = sanitizeConfig({
    x: 'bad',
    y: 120.6,
    customWidth: 9999,
    customVideoHeight: 10,
    opacity: 0.2,
    compact: 1,
    videoFit: 'stretch',
    hideOwnVideo: 1,
  });
  assert.equal(cfg.x, null);
  assert.equal(cfg.y, 121);
  assert.equal(cfg.customWidth, SIZE_LIMITS.maxWidth);
  assert.equal(cfg.customVideoHeight, SIZE_LIMITS.minVideoHeight);
  assert.equal(cfg.opacity, 0.3);
  assert.equal(cfg.showVideo, true);
  assert.equal(cfg.pinAllDesktops, true);
  assert.equal('compact' in cfg, false);
  assert.equal('hideOwnVideo' in cfg, false);
  assert.equal('videoFit' in cfg, false);
  assert.deepEqual(cfg.shortcuts, DEFAULT_SHORTCUTS);
});

test('saveConfig, saveConfigSnapshot, and saveConfigAsync persist atomically without leftover tmp files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-cfg-'));
  const cfgPath = path.join(tmpDir, 'config.json');

  try {
    const initial = loadConfig(cfgPath);
    assert.deepEqual(initial.shortcuts, DEFAULT_SHORTCUTS);

    saveConfig(
      {
        x: 50,
        y: 80,
        customWidth: 460,
        customVideoHeight: 240,
        opacity: 0.65,
        shortcuts: { toggleScreenShare: 'CommandOrControl+Alt+P' },
      },
      cfgPath
    );
    const loaded = loadConfig(cfgPath);
    assert.equal(loaded.x, 50);
    assert.equal(loaded.y, 80);
    assert.equal(loaded.customWidth, 460);
    assert.equal(loaded.customVideoHeight, 240);
    assert.equal(loaded.opacity, 0.65);
    assert.equal(loaded.shortcuts.toggleScreenShare, 'CommandOrControl+Alt+P');
    assert.equal(loaded.shortcuts.toggleMute, DEFAULT_SHORTCUTS.toggleMute);

    await Promise.all([
      saveConfigAsync({ ...loaded, opacity: 0.5 }, cfgPath),
      saveConfigAsync({ ...loaded, opacity: 0.7 }, cfgPath),
      saveConfigAsync({ ...loaded, opacity: 0.88 }, cfgPath),
    ]);
    assert.equal(loadConfig(cfgPath).opacity, 0.88);

    saveConfigSnapshot({ ...loaded, opacity: 0.91 }, cfgPath);
    assert.equal(loadConfig(cfgPath).opacity, 0.91);

    const files = fs.readdirSync(tmpDir);
    assert.deepEqual(files, ['config.json']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
