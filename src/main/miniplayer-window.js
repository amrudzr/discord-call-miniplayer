'use strict';

const path = require('node:path');
const { BrowserWindow, screen } = require('electron');
const {
  SIZE_LIMITS,
  WINDOW_SIZES,
  computeWindowSize,
  computeResizeBounds,
  computeVideoHeightFromWindowHeight,
  isRectVisibleOnDisplays,
  computeDefaultPosition,
  clampCustomDimension,
} = require('./window-geometry');
const {
  DEFAULT_SHORTCUTS,
  clampOpacity,
  loadConfig,
  saveConfigSnapshot,
  saveConfigAsync,
  sanitizeConfigSetting,
} = require('./config');
const { isValidAccelerator, IPC_CHANNELS } = require('../shared/ipc-contract');
const { setWindowPinnedAllDesktops } = require('./win-desktop-pin');

const IDLE_DESTROY_DELAY_MS = 3000;
const MANUAL_HIDE_DESTROY_DELAY_MS = 15000;

class MiniplayerWindowController {
  constructor(callbacks = {}) {
    this.onShortcutsChanged = callbacks.onShortcutsChanged || (() => {});
    this.onVideoVisibilityChanged = callbacks.onVideoVisibilityChanged || (() => {});
    this.onVideoTargetChanged = callbacks.onVideoTargetChanged || (() => {});
    this.onClosed = callbacks.onClosed || (() => {});
    this.reloadSeq = Number.isInteger(callbacks.reloadSeq) ? callbacks.reloadSeq : 1;

    this.win = null;
    this.config = loadConfig();
    // Always launch in the smallest compact dimensions; user can resize during the session
    this.config.customWidth = null;
    this.config.customVideoHeight = null;
    this.lastCallState = {
      inCall: false,
      incomingCall: false,
      incomingCallerName: '',
      hasIncomingVideoButton: false,
      hasIncomingDeclineButton: false,
      channelName: 'Discord Call',
      muted: false,
      deafened: false,
      cameraOn: false,
      hasCameraButton: false,
      screenSharing: false,
      hasScreenShareButton: false,
      visibleVideoCount: 0,
      videoSignature: '',
      myPingMs: null,
      myPingLevel: 'unknown',
      connectedAt: null,
    };
    this.videoMeta = {
      active: false,
      index: 0,
      count: 0,
      label: '',
      isOwn: false,
      mirrored: false,
      streams: [],
    };
    this.selectedVideoIndex = 0;
    this.pendingVideoSwitch = false;
    this.settingsOpen = false;
    this.moreOpen = false;
    this.measuredExtraHeight = null;
    this.rendererReady = false;
    this.pinnedOnce = false;
    this.manuallyHidden = false;
    this.saveTimer = null;
    this.saveDirty = false;
    this.stateDirty = false;
    this.appliedBgThrottling = true;
    this.destroyTimer = null;
    this.dragTimer = null;
    this.dragOrigin = null;
    this.resizeTimer = null;
    this.resizeOrigin = null;
    this.appliedSize = null;
    this._onDisplayChanged = () => this.ensureWindowOnScreen();
    this._screenListenersAttached = false;
  }

  attachScreenListeners() {
    if (this._screenListenersAttached) return;
    if (!screen || typeof screen.on !== 'function') return;
    screen.on('display-removed', this._onDisplayChanged);
    screen.on('display-metrics-changed', this._onDisplayChanged);
    this._screenListenersAttached = true;
  }

  detachScreenListeners() {
    if (!this._screenListenersAttached) return;
    if (screen && typeof screen.removeListener === 'function') {
      screen.removeListener('display-removed', this._onDisplayChanged);
      screen.removeListener('display-metrics-changed', this._onDisplayChanged);
    }
    this._screenListenersAttached = false;
  }

  ensureWindowOnScreen() {
    if (!this.win || this.win.isDestroyed()) return;
    const bounds = this.win.getBounds();
    const locked = this.appliedSize || this.getSizeForCurrentState();
    const workAreas = screen.getAllDisplays().map((d) => d.workArea);
    if (isRectVisibleOnDisplays({ x: bounds.x, y: bounds.y, width: locked.width, height: locked.height }, workAreas)) {
      return;
    }
    const pos = computeDefaultPosition(
      locked.width,
      locked.height,
      screen.getPrimaryDisplay().workArea
    );
    this.lockWindowSize(locked.width, locked.height);
    this.win.setBounds({
      x: pos.x,
      y: pos.y,
      width: locked.width,
      height: locked.height,
    });
    this.scheduleSave({ x: pos.x, y: pos.y });
  }

  isSenderMiniplayer(webContents) {
    return Boolean(
      webContents &&
        this.win &&
        !this.win.isDestroyed() &&
        this.win.webContents === webContents
    );
  }

  shouldShowVideoStage() {
    return (
      this.config.showVideo &&
      this.lastCallState.inCall &&
      this.lastCallState.visibleVideoCount > 0
    );
  }

  getSizeForCurrentState() {
    return computeWindowSize({
      hasVideo: this.shouldShowVideoStage(),
      customWidth: this.config.customWidth,
      customVideoHeight: this.config.customVideoHeight,
      settingsOpen: this.settingsOpen,
      moreOpen: this.moreOpen,
      measuredExtraHeight: this.measuredExtraHeight,
    });
  }

  syncBackgroundThrottling() {
    if (!this.win || this.win.isDestroyed()) return;
    const shouldThrottle = !(this.isVisible() && this.shouldShowVideoStage());
    if (this.appliedBgThrottling === shouldThrottle) return;
    this.appliedBgThrottling = shouldThrottle;
    try {
      this.win.webContents.setBackgroundThrottling(shouldThrottle);
    } catch {
      // ignore
    }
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
    if (this.shouldShowVideoStage()) {
      this.onVideoTargetChanged();
    }
  }

  scheduleSave(partial) {
    this.config = { ...this.config, ...partial };
    this.saveDirty = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    const snapshot = this.config;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveDirty = false;
      saveConfigAsync(snapshot).catch((err) => {
        console.warn('[DiscordMiniplayer] Config save failed:', err.message);
      });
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

  scheduleManualHideDestroy() {
    this.cancelIdleDestroy();
    this.destroyTimer = setTimeout(() => {
      this.destroyTimer = null;
      if ((!this.isVisible() || this.manuallyHidden) && this.win && !this.win.isDestroyed()) {
        this.stopDrag();
        this.stopResize();
        this.win.destroy();
      }
    }, MANUAL_HIDE_DESTROY_DELAY_MS);
  }

  createWindow() {
    this.cancelIdleDestroy();
    if (this.win && !this.win.isDestroyed()) return this.win;

    const size = this.getSizeForCurrentState();
    const workAreas = screen.getAllDisplays().map((d) => d.workArea);
    const hasValidPos = isRectVisibleOnDisplays(
      { x: this.config.x, y: this.config.y, width: size.width, height: size.height },
      workAreas
    );
    const pos = hasValidPos
      ? { x: this.config.x, y: this.config.y }
      : computeDefaultPosition(size.width, size.height, screen.getPrimaryDisplay().workArea);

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
        sandbox: true,
        spellcheck: false,
        enableWebSQL: false,
        backgroundThrottling: true,
      },
    });
    this.appliedSize = { width: size.width, height: size.height };
    this.appliedBgThrottling = true;
    this.attachScreenListeners();

    const wc = this.win.webContents;
    wc.on('will-navigate', (event) => {
      event.preventDefault();
    });
    wc.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));

    this.win.setAlwaysOnTop(this.config.alwaysOnTop, 'screen-saver');
    this.win.setOpacity(clampOpacity(this.config.opacity));

    try {
      this.win.setVisibleOnAllWorkspaces(this.config.pinAllDesktops, {
        visibleOnFullScreen: true,
      });
    } catch {
      // Windows uses win-desktop-pin.js
    }

    this.win.loadFile(path.join(__dirname, '..', 'miniplayer', 'index.html'), {
      query: { v: String(this.reloadSeq) },
    });

    wc.on('did-finish-load', () => {
      this.pushRenderState({ force: true });
      this.syncBackgroundThrottling();
      if (this.rendererReady) {
        this.onVideoVisibilityChanged();
      }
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
      this.syncBackgroundThrottling();
      if (this.rendererReady) {
        this.onVideoVisibilityChanged();
      }
    });

    this.win.on('hide', () => {
      this.stopDrag();
      this.stopResize();
      this.syncBackgroundThrottling();
      this.onVideoVisibilityChanged();
    });

    this.win.on('closed', () => {
      this.stopDrag();
      this.stopResize();
      this.detachScreenListeners();
      this.win = null;
      this.appliedSize = null;
      this.appliedBgThrottling = true;
      this.stateDirty = true;
      this.rendererReady = false;
      this.pinnedOnce = false;
      this.settingsOpen = false;
      this.moreOpen = false;
      this.measuredExtraHeight = null;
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

      if (targetX === this.dragOrigin.lastX && targetY === this.dragOrigin.lastY) {
        return;
      }
      this.dragOrigin.lastX = targetX;
      this.dragOrigin.lastY = targetY;

      // Always pass explicit locked width/height to avoid Electron setPosition() fractional-DPI inflation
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
    const bounds = computeResizeBounds({
      hasVideo,
      startHeight: startSize.height,
      settingsOpen: this.settingsOpen,
      moreOpen: this.moreOpen,
      measuredExtraHeight: this.measuredExtraHeight,
    });

    this.win.setMinimumSize(bounds.minWidth, bounds.minHeight);
    this.win.setMaximumSize(bounds.maxWidth, bounds.maxHeight);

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
      minHeight: bounds.minHeight,
      maxHeight: bounds.maxHeight,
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
      const { lastWidth, lastHeight, hasVideo } = this.resizeOrigin;
      this.lockWindowSize(lastWidth, lastHeight);
      this.appliedSize = { width: lastWidth, height: lastHeight };

      const patch = { customWidth: lastWidth };
      if (hasVideo) {
        patch.customVideoHeight = computeVideoHeightFromWindowHeight({
          windowHeight: lastHeight,
          settingsOpen: this.settingsOpen,
          moreOpen: this.moreOpen,
          measuredExtraHeight: this.measuredExtraHeight,
        });
      }
      this.scheduleSave(patch);
      if (hasVideo) {
        this.onVideoTargetChanged();
      }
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
        pinAllDesktops: this.config.pinAllDesktops,
        alwaysOnTop: this.config.alwaysOnTop,
        showVideo: this.config.showVideo,
        shortcuts: this.config.shortcuts,
        settingsOpen: this.settingsOpen,
        moreOpen: this.moreOpen,
      },
    };
  }

  pushRenderState({ force = false } = {}) {
    if (!this.win || this.win.isDestroyed()) {
      this.stateDirty = true;
      return;
    }
    if (!force && !this.isVisible()) {
      this.stateDirty = true;
      return;
    }
    this.stateDirty = false;
    this.win.webContents.send(IPC_CHANNELS.STATE, this.getRenderPayload());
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
    const wasIncomingCall = Boolean(this.lastCallState.incomingCall);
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
      this.syncBackgroundThrottling();
      this.pushRenderState();
      if (
        prevVisibleCount !== this.lastCallState.visibleVideoCount ||
        prevSignature !== this.lastCallState.videoSignature
      ) {
        this.onVideoVisibilityChanged();
      }
    } else if (this.lastCallState.incomingCall) {
      this.cancelIdleDestroy();
      if (!wasIncomingCall) {
        this.manuallyHidden = false;
      }
      if (this.config.autoShowOnCall && !this.manuallyHidden) {
        this.show();
      }
      this.applyWindowSize();
      this.syncBackgroundThrottling();
      this.pushRenderState();
    } else {
      if (wasInCall || wasIncomingCall) {
        this.manuallyHidden = false;
        this.hide();
        this.scheduleIdleDestroy();
      } else {
        this.pushRenderState();
      }
    }
  }

  show() {
    this.cancelIdleDestroy();
    const win = this.createWindow();
    this.ensureWindowOnScreen();
    this.applyWindowSize();
    const wasVisible = win.isVisible();
    if (!wasVisible) {
      win.showInactive();
    }
    this.syncBackgroundThrottling();
    if (!wasVisible || this.stateDirty) {
      this.pushRenderState({ force: true });
    }
  }

  hide() {
    this.stopDrag();
    this.stopResize();
    if (this.win && !this.win.isDestroyed() && this.win.isVisible()) {
      this.win.hide();
    }
    this.syncBackgroundThrottling();
    if (this.manuallyHidden && this.lastCallState.inCall && this.win && !this.win.isDestroyed()) {
      this.scheduleManualHideDestroy();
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

  setOpacity(value, { pushState = false } = {}) {
    const opacity = clampOpacity(value);
    this.scheduleSave({ opacity });
    if (this.win && !this.win.isDestroyed()) {
      this.win.setOpacity(opacity);
    }
    if (pushState) {
      this.pushRenderState();
    }
  }

  setShowVideo(enabled) {
    const showVideo = Boolean(enabled);
    this.scheduleSave({ showVideo });
    this.applyWindowSize();
    this.syncBackgroundThrottling();
    this.pushRenderState();
    this.onVideoVisibilityChanged();
  }

  setMeasuredExtraHeight(extraHeight) {
    if (!this.settingsOpen && !this.moreOpen) return;
    if (!Number.isFinite(extraHeight) || extraHeight < 0) return;
    const clamped = Math.min(480, Math.round(extraHeight));
    if (this.measuredExtraHeight === clamped) return;
    this.measuredExtraHeight = clamped;
    this.applyWindowSize();
  }

  updateConfigSetting(key, value) {
    const check = sanitizeConfigSetting(key, value);
    if (!check.ok) return false;
    if (key === 'opacity') {
      this.setOpacity(check.value, { pushState: true });
      return true;
    }
    if (key === 'showVideo') {
      this.setShowVideo(check.value);
      return true;
    }
    if (key === 'pinAllDesktops') {
      this.setPinAllDesktops(check.value);
      return true;
    }
    this.scheduleSave({ [key]: check.value });
    if (key === 'alwaysOnTop' && this.win && !this.win.isDestroyed()) {
      this.win.setAlwaysOnTop(check.value, 'screen-saver');
    }
    this.pushRenderState();
    return true;
  }

  switchVideo(delta = 1) {
    const streamCount = Array.isArray(this.videoMeta.streams)
      ? this.videoMeta.streams.length
      : 0;
    const count = Math.max(1, streamCount || this.lastCallState.visibleVideoCount || 1);
    const nextIdx = ((this.selectedVideoIndex + delta) % count + count) % count;
    this.selectedVideoIndex = nextIdx;
    this.pendingVideoSwitch = true;

    // 0ms instant view switch when streams are already attached to miniplayer slots
    if (streamCount > 1 && this.videoMeta.streams[nextIdx]) {
      const targetMeta = this.videoMeta.streams[nextIdx];
      this.videoMeta = {
        ...this.videoMeta,
        index: nextIdx,
        label: targetMeta.label || '',
        isOwn: Boolean(targetMeta.isOwn),
        mirrored: Boolean(targetMeta.mirrored),
      };
      this.pushRenderState();
    }

    this.onVideoVisibilityChanged();
  }

  consumeVideoSwitch() {
    const switched = this.pendingVideoSwitch;
    this.pendingVideoSwitch = false;
    return switched;
  }

  setSettingsOpen(open) {
    this.settingsOpen = Boolean(open);
    if (this.settingsOpen) {
      this.moreOpen = false;
    }
    this.measuredExtraHeight = null;
    this.applyWindowSize();
    this.pushRenderState();
  }

  setMoreOpen(open) {
    this.moreOpen = Boolean(open);
    if (this.moreOpen) {
      this.settingsOpen = false;
    }
    this.measuredExtraHeight = null;
    this.applyWindowSize();
    this.pushRenderState();
  }

  updateShortcut(actionKey, accelerator) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SHORTCUTS, actionKey)) return;
    if (!isValidAccelerator(accelerator)) return;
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

  markRendererReady() {
    this.rendererReady = true;
  }

  destroy() {
    this.cancelIdleDestroy();
    this.stopDrag();
    this.stopResize();
    this.detachScreenListeners();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.saveDirty) {
      this.saveDirty = false;
      try {
        saveConfigSnapshot(this.config);
      } catch {
        // ignore on exit
      }
    }
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
    this.appliedSize = null;
    this.rendererReady = false;
  }
}

module.exports = {
  WINDOW_SIZES,
  MiniplayerWindowController,
};
