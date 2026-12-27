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
} = require('../src/main/config');

test('clampOpacity clamps values to [0.3, 1.0]', () => {
  assert.equal(clampOpacity(0.1), 0.3);
  assert.equal(clampOpacity(1.5), 1);
  assert.equal(clampOpacity(0.754), 0.75);
  assert.equal(clampOpacity(NaN), DEFAULT_CONFIG.opacity);
});

test('sanitizeShortcuts preserves valid keys and falls back on invalid ones', () => {
  const result = sanitizeShortcuts({
    toggleMute: 'CommandOrControl+Shift+U',
    toggleCamera: '',
    unknownKey: 'Ctrl+Z',
  });
  assert.equal(result.toggleMute, 'CommandOrControl+Shift+U');
  assert.equal(result.toggleCamera, DEFAULT_SHORTCUTS.toggleCamera);
  assert.equal(result.toggleScreenShare, DEFAULT_SHORTCUTS.toggleScreenShare);
  assert.equal('unknownKey' in result, false);
});

test('clampCustomDimension enforces min/max bounds and preserves null', () => {
  assert.equal(clampCustomDimension(null, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), null);
  assert.equal(clampCustomDimension('bad', SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), null);
  assert.equal(clampCustomDimension(120, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), SIZE_LIMITS.minWidth);
  assert.equal(clampCustomDimension(999, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), SIZE_LIMITS.maxWidth);
  assert.equal(clampCustomDimension(420.4, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth), 420);
});

test('sanitizeConfig applies defaults for invalid input', () => {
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
  assert.equal(cfg.compact, true);
  assert.equal(cfg.showVideo, true);
  assert.equal(cfg.hideOwnVideo, true);
  assert.equal(cfg.videoFit, 'cover');
  assert.equal(cfg.pinAllDesktops, true);
  assert.deepEqual(cfg.shortcuts, DEFAULT_SHORTCUTS);
});

test('saveConfig and loadConfig persist settings, resize dims, and custom shortcuts', () => {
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
        compact: true,
        hideOwnVideo: true,
        videoFit: 'contain',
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
    assert.equal(loaded.compact, true);
    assert.equal(loaded.hideOwnVideo, true);
    assert.equal(loaded.videoFit, 'contain');
    assert.equal(loaded.shortcuts.toggleScreenShare, 'CommandOrControl+Alt+P');
    assert.equal(loaded.shortcuts.toggleMute, DEFAULT_SHORTCUTS.toggleMute);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
