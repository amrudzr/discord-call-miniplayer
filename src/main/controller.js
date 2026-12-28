'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app, ipcMain, globalShortcut, BrowserWindow } = require('electron');
const { MiniplayerWindowController } = require('./miniplayer-window');
const {
  IPC_CHANNELS,
  isAllowedAction,
  isBridgeAction,
  isValidAccelerator,
  sanitizeSdpPayload,
  sanitizeIcePayload,
  tuneLoopbackSdp,
} = require('../shared/ipc-contract');

const BRIDGE_PATH = path.join(__dirname, '..', 'renderer', 'discord-bridge.js');
const ACTIVE_POLL_INTERVAL_MS = 650;
const IDLE_POLL_INTERVAL_MS = 2000;
const SIGNALING_POLL_MS = 15;
const MAX_SIGNALING_TICKS = 200;

function loadBridgeSource() {
  try {
    return fs.readFileSync(BRIDGE_PATH, 'utf8');
  } catch (err) {
    console.error('[DiscordMiniplayer] Unable to read bridge script:', err.message);
    return '';
  }
}

function isDiscordMainUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https:\/\/(ptb\.|canary\.)?discord\.com\/(app|channels|login)/i.test(url);
}

function createController({
  projectRoot = path.resolve(__dirname, '..', '..'),
  version = 'unknown',
  reloadSeq = 1,
  forceReinjectBridge = false,
  preserveVisibility = false,
  prevMainWindow = null,
} = {}) {
  const bridgeToken = crypto.randomBytes(24).toString('hex');
  const cachedBridgeSource = loadBridgeSource();

  let mainDiscordWindow =
    prevMainWindow && !prevMainWindow.isDestroyed() ? prevMainWindow : null;
  let pollTimer = null;
  let pollInFlight = false;
  let pollingActive = false;
  let signalingTimer = null;
  let lastStateJson = '';
  let videoSyncInFlight = false;
  let pendingVideoSync = false;
  let disposed = false;

  const hookedWebContents = new WeakSet();
  const cleanupListeners = [];
  const ipcHandlers = [];
  const registeredAccelerators = new Set();

  const miniplayer = new MiniplayerWindowController({
    reloadSeq,
    onShortcutsChanged: (shortcuts) => registerAllShortcuts(shortcuts),
    onVideoVisibilityChanged: () => syncVideoStream(),
    onClosed: () => stopVideoStream(),
  });

  function dispatchExpr(method, payload = null) {
    return `window.__DISCORD_MINIPLAYER_DISPATCH__ ? window.__DISCORD_MINIPLAYER_DISPATCH__(${JSON.stringify(
      bridgeToken
    )}, ${JSON.stringify(method)}, ${JSON.stringify(payload)}) : null`;
  }

  function execBridge(webContents, method, payload = null) {
    if (!webContents || webContents.isDestroyed()) return Promise.resolve(null);
    return webContents.executeJavaScript(dispatchExpr(method, payload), true);
  }

  function injectBridge(webContents, { replaceExisting = false } = {}) {
    if (disposed || !webContents || webContents.isDestroyed() || !cachedBridgeSource) return;
    const wrappedSource = `(function(__DMP_TOKEN__, __DMP_REPLACE__){${cachedBridgeSource}\n})(${JSON.stringify(
      bridgeToken
    )}, ${JSON.stringify(Boolean(replaceExisting))});`;
    webContents.executeJavaScript(wrappedSource, true).catch((err) => {
      console.error('[DiscordMiniplayer] Bridge injection failed:', err.message);
    });
  }

  function stopSignalingPoll() {
    if (signalingTimer) {
      clearInterval(signalingTimer);
      signalingTimer = null;
    }
  }

  function startSignalingPoll() {
    stopSignalingPoll();
    let ticks = 0;
    signalingTimer = setInterval(() => {
      ticks += 1;
      if (disposed || !mainDiscordWindow || mainDiscordWindow.isDestroyed() || ticks > MAX_SIGNALING_TICKS) {
        stopSignalingPoll();
        return;
      }
      execBridge(mainDiscordWindow.webContents, 'drainSignaling', null)
        .then((res) => {
          if (disposed || !res) return;
          for (const item of res.items || []) {
            if (item && item.type === 'ice' && item.candidate) {
              miniplayer.sendToMiniplayer(IPC_CHANNELS.WEBRTC_ICE, {
                sessionId: res.sessionId || item.sessionId || null,
                candidate: item.candidate,
              });
            }
          }
          if (res.state === 'connected' || res.state === 'completed' || res.state === 'closed') {
            stopSignalingPoll();
          }
        })
        .catch(() => {
          stopSignalingPoll();
        });
    }, SIGNALING_POLL_MS);
  }

  function setDiscordBackgroundThrottling(win, enabled) {
    if (!win || win.isDestroyed()) return;
    try {
      win.webContents.setBackgroundThrottling(Boolean(enabled));
    } catch {
      // ignore
    }
  }

  function stopVideoStream() {
    stopSignalingPoll();
    setDiscordBackgroundThrottling(mainDiscordWindow, true);
    miniplayer.setVideoMeta({ active: false, count: 0, label: '', mirrored: false, streams: [] });
    miniplayer.sendToMiniplayer(IPC_CHANNELS.WEBRTC_STOP, null);
    if (mainDiscordWindow && !mainDiscordWindow.isDestroyed()) {
      execBridge(mainDiscordWindow.webContents, 'stopVideo', null).catch(() => {});
    }
  }

  function syncVideoStream() {
    if (disposed) return;
    if (videoSyncInFlight) {
      pendingVideoSync = true;
      return;
    }
    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;

    const shouldStream =
      miniplayer.isVisible() && miniplayer.rendererReady && miniplayer.shouldShowVideoStage();
    if (!shouldStream) {
      pendingVideoSync = false;
      stopVideoStream();
      return;
    }

    setDiscordBackgroundThrottling(mainDiscordWindow, false);
    videoSyncInFlight = true;
    const userSwitched = miniplayer.consumeVideoSwitch();
    const payload = {
      selectedIndex: miniplayer.selectedVideoIndex,
      userSwitched,
    };

    execBridge(mainDiscordWindow.webContents, 'startVideo', payload)
      .then((res) => {
        if (disposed) return;
        if (!res || !res.active) {
          stopVideoStream();
          return;
        }
        if (Number.isInteger(res.index)) {
          miniplayer.selectedVideoIndex = res.index;
        }
        miniplayer.setVideoMeta({
          active: true,
          index: res.index,
          count: res.count,
          label: res.label || '',
          mirrored: Boolean(res.mirrored),
          streams: Array.isArray(res.streams) ? res.streams : [],
        });

        if (!res.reused && res.sdp) {
          miniplayer.sendToMiniplayer(IPC_CHANNELS.WEBRTC_OFFER, {
            type: res.sdpType || 'offer',
            sdp: tuneLoopbackSdp(res.sdp),
            sessionId: res.sessionId || null,
          });
          startSignalingPoll();
        }
      })
      .catch((err) => {
        console.warn('[DiscordMiniplayer] Video sync error:', err && err.message ? err.message : err);
      })
      .finally(() => {
        videoSyncInFlight = false;
        if (pendingVideoSync && !disposed) {
          pendingVideoSync = false;
          syncVideoStream();
        }
      });
  }

  function getNextPollDelay() {
    if (miniplayer.lastCallState.inCall || miniplayer.isVisible()) {
      return ACTIVE_POLL_INTERVAL_MS;
    }
    return IDLE_POLL_INTERVAL_MS;
  }

  function scheduleNextPoll(delayMs = getNextPollDelay()) {
    if (disposed || !pollingActive) return;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      pollCallState();
    }, delayMs);
  }

  function pollCallState() {
    if (disposed || pollInFlight) return;
    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
    const wc = mainDiscordWindow.webContents;
    if (!wc || wc.isDestroyed() || !isDiscordMainUrl(wc.getURL())) {
      scheduleNextPoll(IDLE_POLL_INTERVAL_MS);
      return;
    }

    pollInFlight = true;
    execBridge(wc, 'getState', null)
      .then((state) => {
        if (disposed || !state || typeof state !== 'object') return;
        const json = JSON.stringify(state);
        if (json === lastStateJson) return;
        lastStateJson = json;
        miniplayer.updateCallState(state);
      })
      .catch(() => {
        // Window may be reloading
      })
      .finally(() => {
        pollInFlight = false;
        scheduleNextPoll();
      });
  }

  function startPolling() {
    pollingActive = true;
    scheduleNextPoll(ACTIVE_POLL_INTERVAL_MS);
  }

  function stopPolling() {
    pollingActive = false;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function focusDiscordMain() {
    if (mainDiscordWindow && !mainDiscordWindow.isDestroyed()) {
      if (mainDiscordWindow.isMinimized()) mainDiscordWindow.restore();
      mainDiscordWindow.show();
      mainDiscordWindow.focus();
    }
  }

  function sendActionToDiscord(action) {
    if (!isAllowedAction(action)) return;
    if (action === 'focus-discord') {
      focusDiscordMain();
      return;
    }
    if (!isBridgeAction(action)) return;
    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;

    execBridge(mainDiscordWindow.webContents, 'action', { action })
      .then((res) => {
        if (disposed) return;
        if (action === 'toggle-screenshare' && res && res.startedPicker) {
          focusDiscordMain();
        }
        setTimeout(() => {
          if (!disposed) pollCallState();
        }, 140);
      })
      .catch(() => {});
  }

  function unregisterAllShortcuts() {
    for (const accel of registeredAccelerators) {
      try {
        globalShortcut.unregister(accel);
      } catch {
        // ignore
      }
    }
    registeredAccelerators.clear();
  }

  function registerAllShortcuts(shortcuts) {
    unregisterAllShortcuts();
    const map = {
      toggleMiniplayer: () => miniplayer.toggleManual(),
      toggleMute: () => sendActionToDiscord('toggle-mute'),
      toggleDeafen: () => sendActionToDiscord('toggle-deafen'),
      toggleCamera: () => sendActionToDiscord('toggle-camera'),
      toggleScreenShare: () => sendActionToDiscord('toggle-screenshare'),
      toggleVideoPanel: () => miniplayer.setShowVideo(!miniplayer.config.showVideo),
      nextVideo: () => miniplayer.switchVideo(1),
      disconnect: () => sendActionToDiscord('disconnect'),
    };

    for (const [key, handler] of Object.entries(map)) {
      const accel = shortcuts && shortcuts[key];
      if (!isValidAccelerator(accel)) continue;
      try {
        if (globalShortcut.register(accel, handler)) {
          registeredAccelerators.add(accel);
        }
      } catch (err) {
        console.warn(`[DiscordMiniplayer] Failed to register ${key} (${accel}):`, err.message);
      }
    }
  }

  function onMiniplayerIpc(channel, handler) {
    const wrapped = (event, payload) => {
      if (disposed || !event || !miniplayer.isSenderMiniplayer(event.sender)) {
        return;
      }
      handler(event, payload);
    };
    ipcMain.on(channel, wrapped);
    ipcHandlers.push([channel, wrapped]);
  }

  function registerIpc() {
    onMiniplayerIpc(IPC_CHANNELS.ACTION, (_event, action) => {
      if (!isAllowedAction(action)) return;
      if (action === 'hide') {
        miniplayer.manuallyHidden = true;
        miniplayer.hide();
        return;
      }
      sendActionToDiscord(action);
    });

    onMiniplayerIpc(IPC_CHANNELS.DRAG_START, () => miniplayer.startDrag());
    onMiniplayerIpc(IPC_CHANNELS.DRAG_STOP, () => miniplayer.stopDrag());
    onMiniplayerIpc(IPC_CHANNELS.RESIZE_START, () => miniplayer.startResize());
    onMiniplayerIpc(IPC_CHANNELS.RESIZE_STOP, () => miniplayer.stopResize());
    onMiniplayerIpc(IPC_CHANNELS.RESIZE_RESET, () => miniplayer.resetSize());
    onMiniplayerIpc(IPC_CHANNELS.SET_OPACITY, (_event, value) => miniplayer.setOpacity(value));
    onMiniplayerIpc(IPC_CHANNELS.SET_SHOW_VIDEO, (_event, enabled) => miniplayer.setShowVideo(enabled));
    onMiniplayerIpc(IPC_CHANNELS.SWITCH_VIDEO, (_event, delta) => {
      const n = Number(delta);
      if (!Number.isInteger(n) || (n !== 1 && n !== -1)) return;
      miniplayer.switchVideo(n);
    });
    onMiniplayerIpc(IPC_CHANNELS.SET_SETTINGS_OPEN, (_event, open) => miniplayer.setSettingsOpen(open));
    onMiniplayerIpc(IPC_CHANNELS.SET_MORE_OPEN, (_event, open) => miniplayer.setMoreOpen(open));
    onMiniplayerIpc(IPC_CHANNELS.UPDATE_SHORTCUT, (_event, payload) => {
      if (!payload || typeof payload !== 'object') return;
      if (typeof payload.key !== 'string' || !isValidAccelerator(payload.accelerator)) return;
      miniplayer.updateShortcut(payload.key, payload.accelerator);
    });
    onMiniplayerIpc(IPC_CHANNELS.RESET_SHORTCUTS, () => miniplayer.resetShortcuts());
    onMiniplayerIpc(IPC_CHANNELS.SET_PIN_ALL_DESKTOPS, (_event, enabled) =>
      miniplayer.setPinAllDesktops(enabled)
    );
    onMiniplayerIpc(IPC_CHANNELS.REQUEST_STATE, () => {
      miniplayer.markRendererReady();
      miniplayer.pushRenderState();
      syncVideoStream();
    });

    onMiniplayerIpc(IPC_CHANNELS.WEBRTC_ANSWER, (_event, rawAnswer) => {
      const answer = sanitizeSdpPayload(rawAnswer, 'answer');
      if (!answer || !mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
      answer.sdp = tuneLoopbackSdp(answer.sdp);
      execBridge(mainDiscordWindow.webContents, 'setAnswer', answer).catch((err) => {
        console.warn('[DiscordMiniplayer] WebRTC answer error:', err && err.message ? err.message : err);
      });
    });

    onMiniplayerIpc(IPC_CHANNELS.WEBRTC_RESYNC, () => {
      syncVideoStream();
    });

    onMiniplayerIpc(IPC_CHANNELS.WEBRTC_ICE, (_event, rawIce) => {
      const ice = sanitizeIcePayload(rawIce);
      if (!ice || !mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
      execBridge(mainDiscordWindow.webContents, 'addIce', ice).catch(() => {});
    });
  }

  function hookWindow(win, { replaceBridge = false } = {}) {
    if (disposed || !win || win.isDestroyed()) return;
    if (miniplayer.win && win === miniplayer.win) return;
    const wc = win.webContents;
    if (!wc || wc.isDestroyed() || hookedWebContents.has(wc)) return;
    hookedWebContents.add(wc);

    const switchMainWindow = (nextWin) => {
      if (mainDiscordWindow && mainDiscordWindow !== nextWin) {
        setDiscordBackgroundThrottling(mainDiscordWindow, true);
      }
      mainDiscordWindow = nextWin;
    };

    const maybeInject = (replaceExisting = false) => {
      if (disposed || wc.isDestroyed()) return;
      const url = wc.getURL();
      if (isDiscordMainUrl(url)) {
        switchMainWindow(win);
        lastStateJson = '';
        injectBridge(wc, { replaceExisting });
        startPolling();
        setTimeout(() => {
          if (!disposed) {
            pollCallState();
            syncVideoStream();
          }
        }, 350);
      }
    };

    const onDidFinishLoad = () => maybeInject(false);
    const onDidNavigateInPage = () => {
      if (!disposed && !wc.isDestroyed() && isDiscordMainUrl(wc.getURL())) {
        switchMainWindow(win);
        startPolling();
      }
    };
    const onClosed = () => {
      if (mainDiscordWindow === win) {
        mainDiscordWindow = null;
        lastStateJson = '';
        stopPolling();
        stopVideoStream();
        miniplayer.hide();
      }
    };

    wc.on('did-finish-load', onDidFinishLoad);
    wc.on('did-navigate-in-page', onDidNavigateInPage);
    win.on('closed', onClosed);

    cleanupListeners.push(() => {
      if (!wc.isDestroyed()) {
        wc.removeListener('did-finish-load', onDidFinishLoad);
        wc.removeListener('did-navigate-in-page', onDidNavigateInPage);
      }
      if (!win.isDestroyed()) {
        win.removeListener('closed', onClosed);
      }
    });

    if (wc.getURL() && isDiscordMainUrl(wc.getURL())) {
      maybeInject(replaceBridge);
    }
  }

  const onBrowserWindowCreated = (_event, win) => {
    hookWindow(win, { replaceBridge: false });
  };

  function start() {
    registerIpc();
    app.on('browser-window-created', onBrowserWindowCreated);

    const bootstrap = () => {
      if (disposed) return;
      registerAllShortcuts(miniplayer.config.shortcuts);
      for (const win of BrowserWindow.getAllWindows()) {
        hookWindow(win, { replaceBridge: forceReinjectBridge });
      }
      if (preserveVisibility) {
        miniplayer.show();
      }
    };

    if (app.isReady()) {
      bootstrap();
    } else {
      app.whenReady().then(bootstrap);
    }

    console.log(`[DiscordMiniplayer] Controller v${version} active (root=${projectRoot}).`);
  }

  function getReloadSnapshot() {
    return {
      wasVisible: miniplayer.isVisible(),
      mainDiscordWindow:
        mainDiscordWindow && !mainDiscordWindow.isDestroyed() ? mainDiscordWindow : null,
    };
  }

  function dispose({ forReload = false } = {}) {
    if (disposed) return;
    disposed = true;

    stopPolling();
    stopSignalingPoll();
    setDiscordBackgroundThrottling(mainDiscordWindow, true);
    unregisterAllShortcuts();

    if (mainDiscordWindow && !mainDiscordWindow.isDestroyed()) {
      execBridge(mainDiscordWindow.webContents, forReload ? 'teardown' : 'stopVideo', null).catch(
        () => {}
      );
    }

    app.removeListener('browser-window-created', onBrowserWindowCreated);

    for (const [channel, wrapped] of ipcHandlers) {
      ipcMain.removeListener(channel, wrapped);
    }
    ipcHandlers.length = 0;

    for (const fn of cleanupListeners) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    cleanupListeners.length = 0;

    miniplayer.destroy();
  }

  return {
    start,
    dispose,
    getReloadSnapshot,
  };
}

module.exports = {
  createController,
  isDiscordMainUrl,
};
