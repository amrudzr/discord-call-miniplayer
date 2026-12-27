'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, ipcMain, globalShortcut, BrowserWindow } = require('electron');
const { MiniplayerWindowController } = require('./miniplayer-window');

const SINGLETON_KEY = '__DISCORD_CALL_MINIPLAYER_LOADED__';
const BRIDGE_PATH = path.join(__dirname, '..', 'renderer', 'discord-bridge.js');
const POLL_INTERVAL_MS = 650;
const SIGNALING_POLL_MS = 40;

function init() {
  if (global[SINGLETON_KEY]) return;
  global[SINGLETON_KEY] = true;

  let mainDiscordWindow = null;
  let pollTimer = null;
  let signalingTimer = null;
  let lastStateJson = '';
  let videoSyncInFlight = false;
  const hookedWebContents = new WeakSet();
  const registeredAccelerators = new Set();

  const miniplayer = new MiniplayerWindowController({
    onShortcutsChanged: (shortcuts) => registerAllShortcuts(shortcuts),
    onVideoVisibilityChanged: () => syncVideoStream(),
    onClosed: () => stopVideoStream(),
  });

  function isDiscordMainUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /^https:\/\/(ptb\.|canary\.)?discord\.com\/(app|channels|login)/i.test(url);
  }

  function injectBridge(webContents) {
    if (!webContents || webContents.isDestroyed()) return;
    try {
      const bridgeSource = fs.readFileSync(BRIDGE_PATH, 'utf8');
      webContents.executeJavaScript(bridgeSource, true).catch((err) => {
        console.error('[DiscordMiniplayer] Bridge injection failed:', err.message);
      });
    } catch (err) {
      console.error('[DiscordMiniplayer] Unable to read bridge script:', err.message);
    }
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
      if (!mainDiscordWindow || mainDiscordWindow.isDestroyed() || ticks > 125) {
        stopSignalingPoll();
        return;
      }
      mainDiscordWindow.webContents
        .executeJavaScript(
          'window.__DISCORD_MINIPLAYER_DRAIN_SIGNALING__ ? window.__DISCORD_MINIPLAYER_DRAIN_SIGNALING__() : null',
          true
        )
        .then((res) => {
          if (!res) return;
          for (const item of res.items || []) {
            if (item.type === 'ice') {
              miniplayer.sendToMiniplayer('webrtc:ice', item.candidate);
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

  function setDiscordBackgroundThrottling(enabled) {
    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
    try {
      mainDiscordWindow.webContents.setBackgroundThrottling(Boolean(enabled));
    } catch {
      // ignore
    }
  }

  function stopVideoStream() {
    stopSignalingPoll();
    setDiscordBackgroundThrottling(true);
    miniplayer.setVideoMeta({ active: false, count: 0, label: '', isOwn: false });
    miniplayer.sendToMiniplayer('webrtc:stop', null);
    if (mainDiscordWindow && !mainDiscordWindow.isDestroyed()) {
      mainDiscordWindow.webContents
        .executeJavaScript(
          'window.__DISCORD_MINIPLAYER_STOP_VIDEO__ && window.__DISCORD_MINIPLAYER_STOP_VIDEO__();',
          true
        )
        .catch(() => {});
    }
  }

  function syncVideoStream() {
    if (videoSyncInFlight) return;
    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;

    const shouldStream = miniplayer.isVisible() && miniplayer.shouldShowVideoStage();
    if (!shouldStream) {
      stopVideoStream();
      return;
    }

    // Keep Discord main window unthrottled while streaming live video so frames never stall
    setDiscordBackgroundThrottling(false);
    videoSyncInFlight = true;
    const idx = miniplayer.selectedVideoIndex;
    const hideOwn = miniplayer.config.hideOwnVideo;

    mainDiscordWindow.webContents
      .executeJavaScript(
        `window.__DISCORD_MINIPLAYER_START_VIDEO__ ? window.__DISCORD_MINIPLAYER_START_VIDEO__(${idx}, ${hideOwn}) : null`,
        true
      )
      .then((res) => {
        if (!res || !res.active) {
          stopVideoStream();
          return;
        }
        miniplayer.setVideoMeta({
          active: true,
          index: res.index,
          count: res.count,
          label: res.label,
          isOwn: res.isOwn,
        });

        if (!res.reused && res.sdp) {
          miniplayer.sendToMiniplayer('webrtc:offer', {
            type: res.sdpType || 'offer',
            sdp: res.sdp,
          });
          startSignalingPoll();
        }
      })
      .catch((err) => {
        console.warn('[DiscordMiniplayer] Video sync error:', err && err.message ? err.message : err);
      })
      .finally(() => {
        videoSyncInFlight = false;
      });
  }

  function pollCallState() {
    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
    const wc = mainDiscordWindow.webContents;
    if (!wc || wc.isDestroyed() || !isDiscordMainUrl(wc.getURL())) return;

    const opts = JSON.stringify({ hideOwnVideo: miniplayer.config.hideOwnVideo });
    wc.executeJavaScript(
      `window.__DISCORD_MINIPLAYER_GET_STATE__ ? window.__DISCORD_MINIPLAYER_GET_STATE__(${opts}) : null`,
      true
    )
      .then((state) => {
        if (!state || typeof state !== 'object') return;
        const json = JSON.stringify(state);
        if (json === lastStateJson) return;
        lastStateJson = json;
        miniplayer.updateCallState(state);
      })
      .catch(() => {
        // Window may be reloading
      });
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(pollCallState, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = null;
  }

  function focusDiscordMain() {
    if (mainDiscordWindow && !mainDiscordWindow.isDestroyed()) {
      if (mainDiscordWindow.isMinimized()) mainDiscordWindow.restore();
      mainDiscordWindow.show();
      mainDiscordWindow.focus();
    }
  }

  function sendActionToDiscord(action) {
    if (action === 'focus-discord') {
      focusDiscordMain();
      return;
    }

    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
    mainDiscordWindow.webContents
      .executeJavaScript(
        `window.__DISCORD_MINIPLAYER_ACTION__ ? window.__DISCORD_MINIPLAYER_ACTION__(${JSON.stringify(
          action
        )}) : { ok: false }`,
        true
      )
      .then((res) => {
        if (action === 'toggle-screenshare' && res && res.startedPicker) {
          focusDiscordMain();
        }
        setTimeout(pollCallState, 140);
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
      toggleOwnVideo: () => miniplayer.setHideOwnVideo(!miniplayer.config.hideOwnVideo),
      nextVideo: () => miniplayer.switchVideo(1),
      disconnect: () => sendActionToDiscord('disconnect'),
    };

    for (const [key, handler] of Object.entries(map)) {
      const accel = shortcuts && shortcuts[key];
      if (!accel) continue;
      try {
        if (globalShortcut.register(accel, handler)) {
          registeredAccelerators.add(accel);
        }
      } catch (err) {
        console.warn(`[DiscordMiniplayer] Failed to register ${key} (${accel}):`, err.message);
      }
    }
  }

  function registerIpc() {
    ipcMain.on('miniplayer:action', (_event, action) => {
      if (action === 'hide') {
        miniplayer.manuallyHidden = true;
        miniplayer.hide();
        return;
      }
      sendActionToDiscord(action);
    });

    ipcMain.on('miniplayer:drag-start', () => miniplayer.startDrag());
    ipcMain.on('miniplayer:drag-stop', () => miniplayer.stopDrag());
    ipcMain.on('miniplayer:resize-start', () => miniplayer.startResize());
    ipcMain.on('miniplayer:resize-stop', () => miniplayer.stopResize());
    ipcMain.on('miniplayer:resize-reset', () => miniplayer.resetSize());
    ipcMain.on('miniplayer:set-opacity', (_event, value) => miniplayer.setOpacity(value));
    ipcMain.on('miniplayer:set-compact', (_event, compact) => miniplayer.setCompact(compact));
    ipcMain.on('miniplayer:set-show-video', (_event, enabled) => miniplayer.setShowVideo(enabled));
    ipcMain.on('miniplayer:set-hide-own-video', (_event, hidden) => {
      miniplayer.setHideOwnVideo(hidden);
      setTimeout(pollCallState, 80);
    });
    ipcMain.on('miniplayer:set-video-fit', (_event, fit) => miniplayer.setVideoFit(fit));
    ipcMain.on('miniplayer:switch-video', (_event, delta) => miniplayer.switchVideo(delta));
    ipcMain.on('miniplayer:set-settings-open', (_event, open) => miniplayer.setSettingsOpen(open));
    ipcMain.on('miniplayer:set-shortcuts-open', (_event, open) => miniplayer.setShortcutsOpen(open));
    ipcMain.on('miniplayer:update-shortcut', (_event, payload) => {
      if (payload && payload.key && payload.accelerator) {
        miniplayer.updateShortcut(payload.key, payload.accelerator);
      }
    });
    ipcMain.on('miniplayer:reset-shortcuts', () => miniplayer.resetShortcuts());
    ipcMain.on('miniplayer:set-pin-all-desktops', (_event, enabled) =>
      miniplayer.setPinAllDesktops(enabled)
    );
    ipcMain.on('miniplayer:request-state', () => {
      miniplayer.pushRenderState();
      syncVideoStream();
    });

    // One-time WebRTC signaling relay from miniplayer -> Discord
    ipcMain.on('webrtc:answer', (_event, answer) => {
      if (!mainDiscordWindow || mainDiscordWindow.isDestroyed() || !answer) return;
      mainDiscordWindow.webContents
        .executeJavaScript(
          `window.__DISCORD_MINIPLAYER_SET_ANSWER__ && window.__DISCORD_MINIPLAYER_SET_ANSWER__(${JSON.stringify(
            answer
          )});`,
          true
        )
        .catch((err) => {
          console.warn('[DiscordMiniplayer] WebRTC answer error:', err && err.message ? err.message : err);
        });
    });

    ipcMain.on('webrtc:resync', () => {
      syncVideoStream();
    });

    ipcMain.on('webrtc:ice', (_event, candidate) => {
      if (!mainDiscordWindow || mainDiscordWindow.isDestroyed() || !candidate) return;
      mainDiscordWindow.webContents
        .executeJavaScript(
          `window.__DISCORD_MINIPLAYER_ADD_ICE__ && window.__DISCORD_MINIPLAYER_ADD_ICE__(${JSON.stringify(
            candidate
          )});`,
          true
        )
        .catch(() => {});
    });
  }

  function hookWindow(win) {
    if (!win || win.isDestroyed()) return;
    const wc = win.webContents;
    if (!wc || hookedWebContents.has(wc)) return;
    hookedWebContents.add(wc);

    const maybeInject = () => {
      if (wc.isDestroyed()) return;
      const url = wc.getURL();
      if (isDiscordMainUrl(url)) {
        mainDiscordWindow = win;
        injectBridge(wc);
        startPolling();
        setTimeout(pollCallState, 400);
      }
    };

    wc.on('did-finish-load', maybeInject);
    wc.on('did-navigate-in-page', () => {
      if (isDiscordMainUrl(wc.getURL())) {
        mainDiscordWindow = win;
        startPolling();
      }
    });

    win.on('closed', () => {
      if (mainDiscordWindow === win) {
        mainDiscordWindow = null;
        stopPolling();
        stopVideoStream();
        miniplayer.hide();
      }
    });

    if (wc.getURL() && isDiscordMainUrl(wc.getURL())) {
      maybeInject();
    }
  }

  registerIpc();

  app.on('browser-window-created', (_event, win) => {
    hookWindow(win);
  });

  app.whenReady().then(() => {
    registerAllShortcuts(miniplayer.config.shortcuts);
    for (const win of BrowserWindow.getAllWindows()) {
      hookWindow(win);
    }
  });

  app.on('will-quit', () => {
    stopPolling();
    stopVideoStream();
    unregisterAllShortcuts();
    miniplayer.destroy();
  });

  console.log('[DiscordMiniplayer] v2 controller loaded from C:\\projects\\tools\\discord-tools.');
}

init();
