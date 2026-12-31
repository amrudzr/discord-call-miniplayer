'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app, ipcMain, globalShortcut, BrowserWindow, screen } = require('electron');
const { MiniplayerWindowController } = require('./miniplayer-window');
const { VIDEO_CHROME_HEIGHT, getExtraDrawerHeight } = require('./window-geometry');
const {
  IPC_CHANNELS,
  isAllowedAction,
  isBridgeAction,
  isAllowedFeatureQuery,
  isValidAccelerator,
  isValidExtraHeight,
  sanitizeSdpPayload,
  sanitizeIcePayload,
  tuneLoopbackSdp,
} = require('../shared/ipc-contract');

const BRIDGE_PATH = path.join(__dirname, '..', 'renderer', 'discord-bridge.js');
const VIDEO_POLL_INTERVAL_MS = 750;
const AUDIO_POLL_INTERVAL_MS = 1200;
const INCOMING_POLL_INTERVAL_MS = 650;
const JOIN_FIRST_POLL_MS = 35;
const JOIN_BURST_POLL_MS = 100;
const MAX_JOIN_BURST_TICKS = 30;
const HIDDEN_OR_IDLE_POLL_INTERVAL_MS = 2500;
const MINIMIZED_IDLE_POLL_INTERVAL_MS = 5000;
const VIDEO_TARGET_DEBOUNCE_MS = 180;
const VIDEO_HEAL_COOLDOWN_MS = 2000;
const SIGNALING_POLL_MS = 40;
const MAX_SIGNALING_TICKS = 125;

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
  manuallyHidden = false,
  selectedVideoIndex = 0,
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
  let signalingInFlight = false;
  let videoTargetTimer = null;
  let videoStreamActive = false;
  let lastSenderActive = false;
  let lastVideoHealAt = 0;
  let mainWindowMinimizedOrHidden = false;
  let joinBurstTicksRemaining = 0;
  let joinBurstActive = false;
  let lastBridgeStateSeq = null;
  let lastStateJson = '';
  let videoSyncInFlight = false;
  let pendingVideoSync = false;
  let disposed = false;

  const hookedWebContents = new WeakSet();
  const throttledWindows = new WeakMap();
  const cleanupListeners = [];
  const ipcHandlers = [];
  const alwaysOnAccelerators = new Set();
  const callAccelerators = new Set();
  let callShortcutsActive = false;

  const miniplayer = new MiniplayerWindowController({
    reloadSeq,
    onShortcutsChanged: (shortcuts) => syncShortcuts(shortcuts, { force: true }),
    onVideoVisibilityChanged: () => syncVideoStream(),
    onVideoTargetChanged: () => scheduleVideoTargetUpdate(),
    onClosed: () => stopVideoStream(),
  });
  miniplayer.manuallyHidden = Boolean(manuallyHidden);
  if (Number.isInteger(selectedVideoIndex) && selectedVideoIndex >= 0) {
    miniplayer.selectedVideoIndex = selectedVideoIndex;
  }

  function dispatchExpr(method, payload = null) {
    return `window.__DISCORD_MINIPLAYER_DISPATCH__ ? window.__DISCORD_MINIPLAYER_DISPATCH__(${JSON.stringify(
      bridgeToken
    )}, ${JSON.stringify(method)}, ${JSON.stringify(payload)}) : null`;
  }

  function execBridge(webContents, method, payload = null, userGesture = false) {
    if (!webContents || webContents.isDestroyed()) return Promise.resolve(null);
    return webContents.executeJavaScript(dispatchExpr(method, payload), Boolean(userGesture));
  }

  function injectBridge(webContents, { replaceExisting = false } = {}) {
    if (disposed || !webContents || webContents.isDestroyed() || !cachedBridgeSource) return;
    const wrappedSource = `(function(__DMP_TOKEN__, __DMP_REPLACE__){${cachedBridgeSource}\n})(${JSON.stringify(
      bridgeToken
    )}, ${JSON.stringify(Boolean(replaceExisting))});`;
    webContents.executeJavaScript(wrappedSource, false).catch((err) => {
      console.error('[DiscordMiniplayer] Bridge injection failed:', err.message);
    });
  }

  function stopSignalingPoll() {
    if (signalingTimer) {
      clearInterval(signalingTimer);
      signalingTimer = null;
    }
    signalingInFlight = false;
  }

  function clearVideoTargetTimer() {
    if (videoTargetTimer) {
      clearTimeout(videoTargetTimer);
      videoTargetTimer = null;
    }
  }

  function startSignalingPoll() {
    stopSignalingPoll();
    let ticks = 0;
    signalingTimer = setInterval(() => {
      if (signalingInFlight) return;
      ticks += 1;
      if (disposed || !mainDiscordWindow || mainDiscordWindow.isDestroyed() || ticks > MAX_SIGNALING_TICKS) {
        stopSignalingPoll();
        return;
      }
      signalingInFlight = true;
      execBridge(mainDiscordWindow.webContents, 'drainSignaling', null, false)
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
        })
        .finally(() => {
          signalingInFlight = false;
        });
    }, SIGNALING_POLL_MS);
  }

  function setDiscordBackgroundThrottling(win, enabled) {
    if (!win || win.isDestroyed()) return;
    const next = Boolean(enabled);
    if (throttledWindows.get(win) === next) return;
    throttledWindows.set(win, next);
    try {
      win.webContents.setBackgroundThrottling(next);
    } catch {
      // ignore
    }
  }

  function getVideoTargetDimensions() {
    const size = miniplayer.getSizeForCurrentState();
    const extraDrawer = getExtraDrawerHeight({
      settingsOpen: miniplayer.settingsOpen,
      moreOpen: miniplayer.moreOpen,
      measuredExtraHeight: miniplayer.measuredExtraHeight,
    });
    const stageCssW = Math.max(120, size.width - 18);
    const stageCssH = Math.max(92, size.height - VIDEO_CHROME_HEIGHT - extraDrawer);

    let scaleFactor = 1;
    try {
      const display =
        miniplayer.win && !miniplayer.win.isDestroyed()
          ? screen.getDisplayMatching(miniplayer.win.getBounds())
          : screen.getPrimaryDisplay();
      if (display && Number.isFinite(display.scaleFactor) && display.scaleFactor > 0) {
        scaleFactor = display.scaleFactor;
      }
    } catch {
      // fallback to 1
    }

    return {
      targetWidth: Math.round(stageCssW * scaleFactor),
      targetHeight: Math.round(stageCssH * scaleFactor),
      cssWidth: Math.round(stageCssW),
    };
  }

  function scheduleVideoTargetUpdate() {
    if (disposed || !videoStreamActive) return;
    clearVideoTargetTimer();
    videoTargetTimer = setTimeout(() => {
      videoTargetTimer = null;
      if (disposed || !videoStreamActive || !mainDiscordWindow || mainDiscordWindow.isDestroyed()) {
        return;
      }
      execBridge(
        mainDiscordWindow.webContents,
        'updateVideoTarget',
        getVideoTargetDimensions(),
        false
      ).catch(() => {});
    }, VIDEO_TARGET_DEBOUNCE_MS);
  }

  function stopVideoStream({ force = false } = {}) {
    stopSignalingPoll();
    clearVideoTargetTimer();
    if (!joinBurstActive) {
      setDiscordBackgroundThrottling(mainDiscordWindow, true);
    }
    if (!videoStreamActive && !force) {
      return;
    }
    videoStreamActive = false;
    lastSenderActive = false;
    miniplayer.setVideoMeta({ active: false, count: 0, label: '', isOwn: false, mirrored: false, streams: [] });
    miniplayer.sendToMiniplayer(IPC_CHANNELS.WEBRTC_STOP, null);
    if (mainDiscordWindow && !mainDiscordWindow.isDestroyed()) {
      execBridge(mainDiscordWindow.webContents, 'stopVideo', null, false).catch(() => {});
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
      ...getVideoTargetDimensions(),
    };

    execBridge(mainDiscordWindow.webContents, 'startVideo', payload, true)
      .then((res) => {
        if (disposed) return;
        if (!res || !res.active) {
          stopVideoStream();
          return;
        }
        videoStreamActive = true;
        lastSenderActive = true;
        if (Number.isInteger(res.index)) {
          miniplayer.selectedVideoIndex = res.index;
        }
        miniplayer.setVideoMeta({
          active: true,
          index: res.index,
          count: res.count,
          label: res.label || '',
          isOwn: Boolean(res.isOwn),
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

  function updateMainWindowActivityState(win) {
    if (!win || win.isDestroyed()) {
      mainWindowMinimizedOrHidden = true;
      return;
    }
    try {
      mainWindowMinimizedOrHidden = win.isMinimized() || !win.isVisible();
    } catch {
      mainWindowMinimizedOrHidden = false;
    }
  }

  function stopJoinBurst() {
    if (!joinBurstActive && joinBurstTicksRemaining === 0) return;
    joinBurstActive = false;
    joinBurstTicksRemaining = 0;
    if (!videoStreamActive && !miniplayer.shouldShowVideoStage()) {
      setDiscordBackgroundThrottling(mainDiscordWindow, true);
    }
  }

  function startJoinBurst() {
    joinBurstActive = true;
    joinBurstTicksRemaining = MAX_JOIN_BURST_TICKS;
    // Unthrottle Discord immediately so background timers & React mount run at full speed during join
    setDiscordBackgroundThrottling(mainDiscordWindow, false);
    scheduleNextPoll(JOIN_FIRST_POLL_MS);
  }

  function getNextPollDelay() {
    if (joinBurstActive && joinBurstTicksRemaining > 0) {
      return JOIN_BURST_POLL_MS;
    }
    const inCall = Boolean(miniplayer.lastCallState.inCall);
    const incoming = Boolean(miniplayer.lastCallState.incomingCall);
    const visible = miniplayer.isVisible();
    if (inCall && visible) {
      return miniplayer.shouldShowVideoStage() ? VIDEO_POLL_INTERVAL_MS : AUDIO_POLL_INTERVAL_MS;
    }
    if (incoming && !inCall) {
      return INCOMING_POLL_INTERVAL_MS;
    }
    if (!inCall && mainWindowMinimizedOrHidden) {
      return MINIMIZED_IDLE_POLL_INTERVAL_MS;
    }
    return HIDDEN_OR_IDLE_POLL_INTERVAL_MS;
  }

  function scheduleNextPoll(delayMs = getNextPollDelay()) {
    if (disposed || !pollingActive) return;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      pollCallState();
    }, delayMs);
  }

  function maybeHealVideoSender(inCall, visibleVideoCount, senderActive) {
    if (
      !inCall ||
      visibleVideoCount <= 0 ||
      senderActive !== false ||
      !miniplayer.isVisible() ||
      !miniplayer.rendererReady ||
      !miniplayer.shouldShowVideoStage()
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastVideoHealAt < VIDEO_HEAL_COOLDOWN_MS) return;
    lastVideoHealAt = now;
    syncVideoStream();
  }

  function pollCallState() {
    if (disposed || pollInFlight) return;
    if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
    const wc = mainDiscordWindow.webContents;
    if (!wc || wc.isDestroyed() || !isDiscordMainUrl(wc.getURL())) {
      scheduleNextPoll(MINIMIZED_IDLE_POLL_INTERVAL_MS);
      return;
    }

    pollInFlight = true;
    const reqPayload = lastBridgeStateSeq !== null ? { sinceSeq: lastBridgeStateSeq } : null;
    execBridge(wc, 'getState', reqPayload, false)
      .then((state) => {
        if (disposed) return;
        if (!state || typeof state !== 'object') {
          lastBridgeStateSeq = null;
          return;
        }
        if (state.unchanged === true) {
          if (Number.isInteger(state.seq)) lastBridgeStateSeq = state.seq;
          maybeHealVideoSender(
            miniplayer.lastCallState.inCall,
            miniplayer.lastCallState.visibleVideoCount,
            lastSenderActive
          );
          return;
        }
        const { seq, unchanged: _unchanged, senderActive, ...cleanState } = state;
        if (typeof senderActive === 'boolean') {
          lastSenderActive = senderActive;
        }
        if (Number.isInteger(seq)) {
          lastBridgeStateSeq = seq;
        } else {
          const json = JSON.stringify(cleanState);
          if (json === lastStateJson) return;
          lastStateJson = json;
        }
        miniplayer.updateCallState(cleanState);
        if (joinBurstActive) {
          if (cleanState.inCall) {
            stopJoinBurst();
          } else {
            const elapsedTicks = MAX_JOIN_BURST_TICKS - joinBurstTicksRemaining;
            if (!cleanState.incomingCall && elapsedTicks >= 10) {
              stopJoinBurst();
            }
          }
        }
        syncShortcuts(miniplayer.config.shortcuts);
        maybeHealVideoSender(
          cleanState.inCall,
          cleanState.visibleVideoCount,
          typeof senderActive === 'boolean' ? senderActive : true
        );
      })
      .catch(() => {
        lastBridgeStateSeq = null;
      })
      .finally(() => {
        pollInFlight = false;
        if (joinBurstActive && joinBurstTicksRemaining > 0) {
          joinBurstTicksRemaining -= 1;
          if (joinBurstTicksRemaining <= 0) stopJoinBurst();
        }
        scheduleNextPoll();
      });
  }

  function startPolling() {
    pollingActive = true;
    scheduleNextPoll(VIDEO_POLL_INTERVAL_MS);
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

    const isJoinAction = action === 'accept-call' || action === 'accept-call-video';
    if (isJoinAction) {
      // Unthrottle Discord BEFORE sending the click so DM navigation, React mount & RTC start immediately
      setDiscordBackgroundThrottling(mainDiscordWindow, false);
      startJoinBurst();
    }

    execBridge(mainDiscordWindow.webContents, 'action', { action }, true)
      .then((res) => {
        if (disposed) return;
        if (isJoinAction) {
          if (!res || !res.ok) {
            stopJoinBurst();
          } else {
            scheduleNextPoll(JOIN_FIRST_POLL_MS);
          }
          return;
        }
        if (action === 'toggle-screenshare' && res && res.startedPicker) {
          focusDiscordMain();
        }
        setTimeout(() => {
          if (!disposed) pollCallState();
        }, 140);
      })
      .catch(() => {
        if (isJoinAction) stopJoinBurst();
      });
  }

  function unregisterAcceleratorSet(setRef) {
    for (const accel of setRef) {
      try {
        globalShortcut.unregister(accel);
      } catch {
        // ignore
      }
    }
    setRef.clear();
  }

  function unregisterAllShortcuts() {
    unregisterAcceleratorSet(callAccelerators);
    unregisterAcceleratorSet(alwaysOnAccelerators);
    callShortcutsActive = false;
  }

  function registerShortcutEntry(targetSet, key, accel, handler) {
    if (!isValidAccelerator(accel)) return;
    try {
      if (globalShortcut.register(accel, handler)) {
        targetSet.add(accel);
      }
    } catch (err) {
      console.warn(`[DiscordMiniplayer] Failed to register ${key} (${accel}):`, err.message);
    }
  }

  // Call-scoped shortcuts prevent hijacking OS/IDE combos when not in a voice call (BUG-03)
  function syncShortcuts(shortcuts, { force = false } = {}) {
    if (disposed) return;
    const shouldActivateCallShortcuts = Boolean(miniplayer.lastCallState.inCall);

    if (force || alwaysOnAccelerators.size === 0) {
      unregisterAcceleratorSet(alwaysOnAccelerators);
      const toggleAccel = shortcuts && shortcuts.toggleMiniplayer;
      registerShortcutEntry(alwaysOnAccelerators, 'toggleMiniplayer', toggleAccel, () =>
        miniplayer.toggleManual()
      );
    }

    if (!force && shouldActivateCallShortcuts === callShortcutsActive) {
      return;
    }

    unregisterAcceleratorSet(callAccelerators);
    callShortcutsActive = shouldActivateCallShortcuts;
    if (!shouldActivateCallShortcuts) {
      return;
    }

    const callMap = {
      toggleMute: () => sendActionToDiscord('toggle-mute'),
      toggleDeafen: () => sendActionToDiscord('toggle-deafen'),
      toggleCamera: () => sendActionToDiscord('toggle-camera'),
      toggleScreenShare: () => sendActionToDiscord('toggle-screenshare'),
      toggleVideoPanel: () => miniplayer.setShowVideo(!miniplayer.config.showVideo),
      nextVideo: () => miniplayer.switchVideo(1),
      disconnect: () => sendActionToDiscord('disconnect'),
    };

    for (const [key, handler] of Object.entries(callMap)) {
      registerShortcutEntry(callAccelerators, key, shortcuts && shortcuts[key], handler);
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
    onMiniplayerIpc(IPC_CHANNELS.SYNC_CONTENT_HEIGHT, (_event, extraHeight) => {
      if (!isValidExtraHeight(extraHeight)) return;
      miniplayer.setMeasuredExtraHeight(Number(extraHeight));
    });
    onMiniplayerIpc(IPC_CHANNELS.UPDATE_SETTING, (_event, payload) => {
      if (!payload || typeof payload !== 'object') return;
      miniplayer.updateConfigSetting(payload.key, payload.value);
    });
    onMiniplayerIpc(IPC_CHANNELS.QUERY_FEATURE, (_event, payload) => {
      const name = payload && typeof payload === 'object' ? payload.name : payload;
      if (!isAllowedFeatureQuery(name)) return;
      if (!mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
      const bridgeMethod = name === 'videoStats' ? 'getVideoStats' : null;
      if (!bridgeMethod) return;
      execBridge(mainDiscordWindow.webContents, bridgeMethod, null, false)
        .then((data) => {
          if (!disposed) {
            miniplayer.sendToMiniplayer(IPC_CHANNELS.FEATURE_RESULT, { name, data });
          }
        })
        .catch(() => {});
    });
    onMiniplayerIpc(IPC_CHANNELS.REQUEST_STATE, () => {
      miniplayer.markRendererReady();
      miniplayer.pushRenderState({ force: true });
      syncVideoStream();
    });

    onMiniplayerIpc(IPC_CHANNELS.WEBRTC_ANSWER, (_event, rawAnswer) => {
      const answer = sanitizeSdpPayload(rawAnswer, 'answer');
      if (!answer || !mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
      answer.sdp = tuneLoopbackSdp(answer.sdp);
      execBridge(mainDiscordWindow.webContents, 'setAnswer', answer, false).catch((err) => {
        console.warn('[DiscordMiniplayer] WebRTC answer error:', err && err.message ? err.message : err);
      });
    });

    onMiniplayerIpc(IPC_CHANNELS.WEBRTC_RESYNC, () => {
      syncVideoStream();
    });

    onMiniplayerIpc(IPC_CHANNELS.WEBRTC_ICE, (_event, rawIce) => {
      const ice = sanitizeIcePayload(rawIce);
      if (!ice || !mainDiscordWindow || mainDiscordWindow.isDestroyed()) return;
      execBridge(mainDiscordWindow.webContents, 'addIce', ice, false).catch(() => {});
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
      updateMainWindowActivityState(nextWin);
    };

    const maybeInject = (replaceExisting = false) => {
      if (disposed || wc.isDestroyed()) return;
      const url = wc.getURL();
      if (isDiscordMainUrl(url)) {
        switchMainWindow(win);
        lastBridgeStateSeq = null;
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
    const onWindowActive = () => {
      if (mainDiscordWindow === win) {
        mainWindowMinimizedOrHidden = false;
        if (pollingActive && !pollInFlight && !miniplayer.lastCallState.inCall) {
          scheduleNextPoll(150);
        }
      }
    };
    const onWindowInactive = () => {
      if (mainDiscordWindow === win) {
        updateMainWindowActivityState(win);
      }
    };
    const onClosed = () => {
      if (mainDiscordWindow === win) {
        mainDiscordWindow = null;
        mainWindowMinimizedOrHidden = true;
        lastBridgeStateSeq = null;
        lastStateJson = '';
        stopJoinBurst();
        stopPolling();
        stopVideoStream();
        miniplayer.hide();
      }
    };

    wc.on('did-finish-load', onDidFinishLoad);
    wc.on('did-navigate-in-page', onDidNavigateInPage);
    win.on('focus', onWindowActive);
    win.on('show', onWindowActive);
    win.on('restore', onWindowActive);
    win.on('minimize', onWindowInactive);
    win.on('hide', onWindowInactive);
    win.on('closed', onClosed);

    cleanupListeners.push(() => {
      if (!wc.isDestroyed()) {
        wc.removeListener('did-finish-load', onDidFinishLoad);
        wc.removeListener('did-navigate-in-page', onDidNavigateInPage);
      }
      if (!win.isDestroyed()) {
        win.removeListener('focus', onWindowActive);
        win.removeListener('show', onWindowActive);
        win.removeListener('restore', onWindowActive);
        win.removeListener('minimize', onWindowInactive);
        win.removeListener('hide', onWindowInactive);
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
      syncShortcuts(miniplayer.config.shortcuts, { force: true });
      for (const win of BrowserWindow.getAllWindows()) {
        hookWindow(win, { replaceBridge: forceReinjectBridge });
      }
      if (preserveVisibility && !miniplayer.manuallyHidden) {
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
      manuallyHidden: Boolean(miniplayer.manuallyHidden),
      selectedVideoIndex: miniplayer.selectedVideoIndex,
      mainDiscordWindow:
        mainDiscordWindow && !mainDiscordWindow.isDestroyed() ? mainDiscordWindow : null,
    };
  }

  function dispose({ forReload = false } = {}) {
    if (disposed) return;
    disposed = true;

    stopJoinBurst();
    stopPolling();
    stopSignalingPoll();
    clearVideoTargetTimer();
    setDiscordBackgroundThrottling(mainDiscordWindow, true);
    unregisterAllShortcuts();

    if (mainDiscordWindow && !mainDiscordWindow.isDestroyed()) {
      execBridge(
        mainDiscordWindow.webContents,
        forReload ? 'teardown' : 'stopVideo',
        null,
        false
      ).catch(() => {});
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
