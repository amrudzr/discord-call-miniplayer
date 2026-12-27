'use strict';

const path = require('node:path');
const { BrowserWindow, screen } = require('electron');
const {
  SIZE_LIMITS,
  DEFAULT_SHORTCUTS,
  clampOpacity,
  clampCustomDimension,
  loadConfig,
  saveConfig,
} = require('./config');
const { setWindowPinnedAllDesktops } = require('./win-desktop-pin');

const WINDOW_SIZES = Object.freeze({
  compact: { width: 292, height: 66 },
  compactVideo: { width: 264, height: 222 },
  expanded: { width: 344, height: 112 },
  video: { width: 344, height: 264 },
});
const COMPACT_VIDEO_CHROME_HEIGHT = 100;
const EXPANDED_VIDEO_CHROME_HEIGHT = 122;
const SETTINGS_DRAWER_HEIGHT = 44;
const SHORTCUTS_DRAWER_HEIGHT = 234;
const IDLE_DESTROY_DELAY_MS = 3000;

function isPointVisibleOnAnyDisplay(x, y, width, height) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const { x: dx, y: dy, width: dw, height: dh } = display.workArea;
    return x + width > dx + 20 && x < dx + dw - 20 && y + height > dy + 20 && y < dy + dh - 20;
  });
}

function getDefaultPosition(width, height) {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: workArea.x + workArea.width - width - 20,
    y: workArea.y + workArea.height - height - 20,
  };
}

class MiniplayerWindowController {
  constructor(callbacks = {}) {
    this.onShortcutsChanged = callbacks.onShortcutsChanged || (() => {});
    this.onVideoVisibilityChanged = callbacks.onVideoVisibilityChanged || (() => {});
    this.onClosed = callbacks.onClosed || (() => {});

    this.win = null;
    this.config = loadConfig();
    this.lastCallState = {
      inCall: false,
      channelName: 'Voice Connected',
      subtitle: 'Discord Call',
      muted: false,
      deafened: false,
      cameraOn: false,
      hasCameraButton: false,
      screenSharing: false,
      hasScreenShareButton: false,
      totalVideoCount: 0,
      visibleVideoCount: 0,
      videoSignature: '',
      hasOwnVideo: false,
      myPingMs: null,
      myPingLevel: 'unknown',
      peerQualityLevel: 'unknown',
      peerQualityLabel: '',
      connectedAt: null,
    };
    this.videoMeta = {
      active: false,
      index: 0,
      count: 0,
      label: '',
      isOwn: false,
    };
    this.selectedVideoIndex = 0;
    this.settingsOpen = false;
    this.shortcutsOpen = false;
    this.pinnedOnce = false;
    this.manuallyHidden = false;
    this.saveTimer = null;
    this.destroyTimer = null;
    this.dragTimer = null;
    this.dragOrigin = null;
    this.resizeTimer = null;
    this.resizeOrigin = null;
    this.appliedSize = null;
  }

  shouldShowVideoStage() {
    return (
      this.config.showVideo &&
      this.lastCallState.inCall &&
      this.lastCallState.visibleVideoCount > 0
    );
  }

  getVideoChromeHeight() {
    return this.config.compact ? COMPACT_VIDEO_CHROME_HEIGHT : EXPANDED_VIDEO_CHROME_HEIGHT;
  }

  getSizeForCurrentState() {
    const hasVideo = this.shouldShowVideoStage();
    let base;

    if (this.config.compact) {
      base = hasVideo ? { ...WINDOW_SIZES.compactVideo } : { ...WINDOW_SIZES.compact };
    } else if (hasVideo) {
      base = { ...WINDOW_SIZES.video };
    } else {
      base = { ...WINDOW_SIZES.expanded };
    }

    if (this.config.customWidth !== null) {
      base.width = clampCustomDimension(
        this.config.customWidth,
        SIZE_LIMITS.minWidth,
        SIZE_LIMITS.maxWidth
      );
    }

    if (hasVideo && this.config.customVideoHeight !== null) {
      const videoHeight = clampCustomDimension(
        this.config.customVideoHeight,
        SIZE_LIMITS.minVideoHeight,
        SIZE_LIMITS.maxVideoHeight
      );
      base.height = this.getVideoChromeHeight() + videoHeight;
    }

    if (!this.config.compact && this.shortcutsOpen) {
      base.height += SHORTCUTS_DRAWER_HEIGHT;
    } else if (!this.config.compact && this.settingsOpen) {
      base.height += SETTINGS_DRAWER_HEIGHT;
    }

    return base;
  }

  lockWindowSize(width, height) {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.setMinimumSize(width, height);
    this.win.setMaximumSize(width, height);
  }

  applyWindowSize(force = false) {
    if (!this.win || this.win.isDestroyed() || this.dragOrigin || this.resizeOrigin) return;
    const size = this.getSizeForCurrentState();
    if (
      !force &&
      this.appliedSize &&
      this.appliedSize.width === size.width &&
      this.appliedSize.height === size.height
    ) {
      return;
    }
    const [x, y] = this.win.getPosition();
    this.lockWindowSize(size.width, size.height);
    this.win.setBounds({ x, y, width: size.width, height: size.height });
    this.appliedSize = { width: size.width, height: size.height };
  }

  scheduleSave(partial) {
    this.config = { ...this.config, ...partial };
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      saveConfig(this.config);
    }, 250);
  }

  cancelIdleDestroy() {
    if (this.destroyTimer) {
      clearTimeout(this.destroyTimer);
      this.destroyTimer = null;
    }
  }

  scheduleIdleDestroy() {
    this.cancelIdleDestroy();
    this.destroyTimer = setTimeout(() => {
      this.destroyTimer = null;
      if (!this.lastCallState.inCall && this.win && !this.win.isDestroyed()) {
        this.stopDrag();
        this.stopResize();
        this.win.destroy();
      }
    }, IDLE_DESTROY_DELAY_MS);
  }

  createWindow() {
    this.cancelIdleDestroy();
    if (this.win && !this.win.isDestroyed()) return this.win;

    const size = this.getSizeForCurrentState();
    const hasValidPos = isPointVisibleOnAnyDisplay(
      this.config.x,
      this.config.y,
      size.width,
      size.height
    );
    const pos = hasValidPos
      ? { x: this.config.x, y: this.config.y }
      : getDefaultPosition(size.width, size.height);

    this.win = new BrowserWindow({
      width: size.width,
      height: size.height,
      minWidth: size.width,
      maxWidth: size.width,
      minHeight: size.height,
      maxHeight: size.height,
      x: pos.x,
      y: pos.y,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: this.config.alwaysOnTop,
      focusable: true,
      hasShadow: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'miniplayer', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        enableWebSQL: false,
        backgroundThrottling: false, // Keep video frames flowing smoothly when unfocused
      },
    });
    this.appliedSize = { width: size.width, height: size.height };

    this.win.setAlwaysOnTop(this.config.alwaysOnTop, 'screen-saver');
    this.win.setOpacity(clampOpacity(this.config.opacity));

    try {
      this.win.setVisibleOnAllWorkspaces(this.config.pinAllDesktops, {
        visibleOnFullScreen: true,
      });
    } catch {
      // Windows uses win-desktop-pin.js
    }

    this.win.loadFile(path.join(__dirname, '..', 'miniplayer', 'index.html'));

    this.win.webContents.on('did-finish-load', () => {
      this.pushRenderState();
      this.onVideoVisibilityChanged();
    });

    this.win.on('show', () => {
      if (this.config.alwaysOnTop && this.win && !this.win.isDestroyed()) {
        this.win.setAlwaysOnTop(true, 'screen-saver');
      }
      if (this.config.pinAllDesktops && !this.pinnedOnce) {
        this.pinnedOnce = true;
        setTimeout(() => {
          if (this.win && !this.win.isDestroyed()) {
            setWindowPinnedAllDesktops(this.win, true).then((res) => {
              if (!res.ok) this.pinnedOnce = false;
            });
          }
        }, 300);
      }
      this.onVideoVisibilityChanged();
    });

    this.win.on('hide', () => {
      this.stopDrag();
      this.stopResize();
      this.onVideoVisibilityChanged();
    });

    this.win.on('closed', () => {
      this.stopDrag();
      this.stopResize();
      this.win = null;
      this.appliedSize = null;
      this.pinnedOnce = false;
      this.settingsOpen = false;
      this.shortcutsOpen = false;
      this.onClosed();
    });

    return this.win;
  }

  startDrag() {
    if (!this.win || this.win.isDestroyed()) return;
    this.stopResize();
    this.stopDrag();

    const cursor = screen.getCursorScreenPoint();
    const [winX, winY] = this.win.getPosition();
    const locked = this.appliedSize || this.getSizeForCurrentState();
    this.lockWindowSize(locked.width, locked.height);

    this.dragOrigin = {
      cursorX: cursor.x,
      cursorY: cursor.y,
      winX,
      winY,
      lastX: winX,
      lastY: winY,
      lockedWidth: locked.width,
      lockedHeight: locked.height,
    };

    this.dragTimer = setInterval(() => {
      if (!this.win || this.win.isDestroyed() || !this.dragOrigin) {
        this.stopDrag();
        return;
      }
      const next = screen.getCursorScreenPoint();
      const targetX = Math.round(this.dragOrigin.winX + (next.x - this.dragOrigin.cursorX));
      const targetY = Math.round(this.dragOrigin.winY + (next.y - this.dragOrigin.cursorY));

      // Skip Win32 calls when pointer has not moved (prevents Windows DPI creep)
      if (targetX === this.dragOrigin.lastX && targetY === this.dragOrigin.lastY) {
        return;
      }
      this.dragOrigin.lastX = targetX;
      this.dragOrigin.lastY = targetY;

      this.win.setBounds({
        x: targetX,
        y: targetY,
        width: this.dragOrigin.lockedWidth,
        height: this.dragOrigin.lockedHeight,
      });
    }, 16);
  }

  stopDrag() {
    if (this.dragTimer) {
      clearInterval(this.dragTimer);
      this.dragTimer = null;
    }
    if (this.dragOrigin && this.win && !this.win.isDestroyed()) {
      this.scheduleSave({ x: this.dragOrigin.lastX, y: this.dragOrigin.lastY });
    }
    this.dragOrigin = null;
  }

  startResize() {
    if (!this.win || this.win.isDestroyed()) return;
    this.stopDrag();
    this.stopResize();

    const cursor = screen.getCursorScreenPoint();
    const [winX, winY] = this.win.getPosition();
    const startSize = this.appliedSize || this.getSizeForCurrentState();
    const hasVideo = this.shouldShowVideoStage();
    const extraDrawer =
      !this.config.compact && this.shortcutsOpen
        ? SHORTCUTS_DRAWER_HEIGHT
        : !this.config.compact && this.settingsOpen
        ? SETTINGS_DRAWER_HEIGHT
        : 0;
    const minHeight = hasVideo
      ? this.getVideoChromeHeight() + SIZE_LIMITS.minVideoHeight + extraDrawer
      : startSize.height;
    const maxHeight = hasVideo
      ? this.getVideoChromeHeight() + SIZE_LIMITS.maxVideoHeight + extraDrawer
      : startSize.height;

    this.win.setMinimumSize(SIZE_LIMITS.minWidth, minHeight);
    this.win.setMaximumSize(SIZE_LIMITS.maxWidth, maxHeight);

    this.resizeOrigin = {
      cursorX: cursor.x,
      cursorY: cursor.y,
      winX,
      winY,
      startWidth: startSize.width,
      startHeight: startSize.height,
      lastWidth: startSize.width,
      lastHeight: startSize.height,
      hasVideo,
      extraDrawer,
      minHeight,
      maxHeight,
    };

    this.resizeTimer = setInterval(() => {
      if (!this.win || this.win.isDestroyed() || !this.resizeOrigin) {
        this.stopResize();
        return;
      }
      const next = screen.getCursorScreenPoint();
      const rawW = this.resizeOrigin.startWidth + (next.x - this.resizeOrigin.cursorX);
      const rawH = this.resizeOrigin.startHeight + (next.y - this.resizeOrigin.cursorY);

      const targetW = clampCustomDimension(rawW, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth);
      const targetH = this.resizeOrigin.hasVideo
        ? clampCustomDimension(rawH, this.resizeOrigin.minHeight, this.resizeOrigin.maxHeight)
        : this.resizeOrigin.startHeight;

      if (targetW === this.resizeOrigin.lastWidth && targetH === this.resizeOrigin.lastHeight) {
        return;
      }

      this.resizeOrigin.lastWidth = targetW;
      this.resizeOrigin.lastHeight = targetH;
      this.appliedSize = { width: targetW, height: targetH };

      this.win.setBounds({
        x: this.resizeOrigin.winX,
        y: this.resizeOrigin.winY,
        width: targetW,
        height: targetH,
      });
    }, 16);
  }

  stopResize() {
    if (this.resizeTimer) {
      clearInterval(this.resizeTimer);
      this.resizeTimer = null;
    }
    if (this.resizeOrigin && this.win && !this.win.isDestroyed()) {
      const { lastWidth, lastHeight, hasVideo, extraDrawer } = this.resizeOrigin;
      this.lockWindowSize(lastWidth, lastHeight);
      this.appliedSize = { width: lastWidth, height: lastHeight };

      const patch = { customWidth: lastWidth };
      if (hasVideo) {
        patch.customVideoHeight = clampCustomDimension(
          lastHeight - this.getVideoChromeHeight() - extraDrawer,
          SIZE_LIMITS.minVideoHeight,
          SIZE_LIMITS.maxVideoHeight
        );
      }
      this.scheduleSave(patch);
    }
    this.resizeOrigin = null;
  }

  resetSize() {
    this.stopResize();
    this.scheduleSave({ customWidth: null, customVideoHeight: null });
    this.applyWindowSize(true);
    this.pushRenderState();
  }

  getRenderPayload() {
    return {
      callState: this.lastCallState,
      videoMeta: this.videoMeta,
      settings: {
        opacity: this.config.opacity,
        compact: this.config.compact,
        pinAllDesktops: this.config.pinAllDesktops,
        alwaysOnTop: this.config.alwaysOnTop,
        showVideo: this.config.showVideo,
        hideOwnVideo: this.config.hideOwnVideo,
        videoFit: this.config.videoFit,
        shortcuts: this.config.shortcuts,
        settingsOpen: this.settingsOpen,
        shortcutsOpen: this.shortcutsOpen,
      },
    };
  }

  pushRenderState() {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents.send('miniplayer:state', this.getRenderPayload());
  }

  sendToMiniplayer(channel, payload) {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents.send(channel, payload);
  }

  setVideoMeta(meta) {
    this.videoMeta = { ...this.videoMeta, ...meta };
    this.pushRenderState();
  }

  updateCallState(nextState) {
    const wasInCall = this.lastCallState.inCall;
    const prevVisibleCount = this.lastCallState.visibleVideoCount;
    const prevSignature = this.lastCallState.videoSignature;

    this.lastCallState = {
      ...this.lastCallState,
      ...nextState,
    };

    if (this.lastCallState.inCall) {
      this.cancelIdleDestroy();
      if (!wasInCall) {
        this.manuallyHidden = false;
      }
      if (this.config.autoShowOnCall && !this.manuallyHidden) {
        this.show();
      }
      this.applyWindowSize();
      this.pushRenderState();
      if (
        prevVisibleCount !== this.lastCallState.visibleVideoCount ||
        prevSignature !== this.lastCallState.videoSignature
      ) {
        this.onVideoVisibilityChanged();
      }
    } else {
      if (wasInCall) {
        this.manuallyHidden = false;
        this.hide();
        this.scheduleIdleDestroy();
      } else {
        this.pushRenderState();
      }
    }
  }

  show() {
    const win = this.createWindow();
    this.applyWindowSize();
    if (!win.isVisible()) {
      win.showInactive();
    }
    this.pushRenderState();
  }

  hide() {
    this.stopDrag();
    this.stopResize();
    if (this.win && !this.win.isDestroyed() && this.win.isVisible()) {
      this.win.hide();
    }
  }

  isVisible() {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.isVisible());
  }

  toggleManual() {
    if (this.isVisible()) {
      this.manuallyHidden = true;
      this.hide();
    } else {
      this.manuallyHidden = false;
      this.show();
    }
  }

  setOpacity(value) {
    const opacity = clampOpacity(value);
    this.scheduleSave({ opacity });
    if (this.win && !this.win.isDestroyed()) {
      this.win.setOpacity(opacity);
    }
    this.pushRenderState();
  }

  setCompact(compact) {
    const nextCompact = Boolean(compact);
    if (nextCompact) {
      this.settingsOpen = false;
      this.shortcutsOpen = false;
    }
    this.scheduleSave({ compact: nextCompact });
    this.applyWindowSize();
    this.pushRenderState();
    this.onVideoVisibilityChanged();
  }

  setShowVideo(enabled) {
    const showVideo = Boolean(enabled);
    this.scheduleSave({ showVideo });
    this.applyWindowSize();
    this.pushRenderState();
    this.onVideoVisibilityChanged();
  }

  setHideOwnVideo(hidden) {
    const hideOwnVideo = Boolean(hidden);
    this.scheduleSave({ hideOwnVideo });
    this.pushRenderState();
    this.onVideoVisibilityChanged();
  }

  setVideoFit(fit) {
    const videoFit = fit === 'contain' ? 'contain' : 'cover';
    this.scheduleSave({ videoFit });
    this.pushRenderState();
  }

  switchVideo(delta = 1) {
    const count = Math.max(1, this.lastCallState.visibleVideoCount || 1);
    this.selectedVideoIndex = ((this.selectedVideoIndex + delta) % count + count) % count;
    this.onVideoVisibilityChanged();
  }

  setSettingsOpen(open) {
    this.settingsOpen = Boolean(open);
    if (this.settingsOpen) {
      this.shortcutsOpen = false;
      if (this.config.compact) this.scheduleSave({ compact: false });
    }
    this.applyWindowSize();
    this.pushRenderState();
  }

  setShortcutsOpen(open) {
    this.shortcutsOpen = Boolean(open);
    if (this.shortcutsOpen) {
      this.settingsOpen = false;
      if (this.config.compact) this.scheduleSave({ compact: false });
    }
    this.applyWindowSize();
    this.pushRenderState();
  }

  updateShortcut(actionKey, accelerator) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SHORTCUTS, actionKey)) return;
    if (typeof accelerator !== 'string' || accelerator.trim().length === 0) return;
    const nextShortcuts = {
      ...this.config.shortcuts,
      [actionKey]: accelerator.trim(),
    };
    this.scheduleSave({ shortcuts: nextShortcuts });
    this.onShortcutsChanged(nextShortcuts);
    this.pushRenderState();
  }

  resetShortcuts() {
    const nextShortcuts = { ...DEFAULT_SHORTCUTS };
    this.scheduleSave({ shortcuts: nextShortcuts });
    this.onShortcutsChanged(nextShortcuts);
    this.pushRenderState();
  }

  async setPinAllDesktops(enabled) {
    const pinAllDesktops = Boolean(enabled);
    this.scheduleSave({ pinAllDesktops });
    if (this.win && !this.win.isDestroyed()) {
      const res = await setWindowPinnedAllDesktops(this.win, pinAllDesktops);
      this.pinnedOnce = pinAllDesktops && res.ok;
    }
    this.pushRenderState();
  }

  destroy() {
    this.cancelIdleDestroy();
    this.stopDrag();
    this.stopResize();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      saveConfig(this.config);
    }
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
    this.appliedSize = null;
  }
}

module.exports = {
  WINDOW_SIZES,
  MiniplayerWindowController,
};
