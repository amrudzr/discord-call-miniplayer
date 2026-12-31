(function () {
  const shell = document.getElementById('shell');
  const btnDragHandle = document.getElementById('btnDragHandle');
  const resizeHandle = document.getElementById('resizeHandle');

  const btnSettings = document.getElementById('btnSettings');
  const btnFocus = document.getElementById('btnFocus');
  const btnHide = document.getElementById('btnHide');

  const incomingDot = document.getElementById('incomingDot');
  const channelNameEl = document.getElementById('channelName');
  const audioMyPingWrap = document.getElementById('audioMyPingWrap');
  const audioTimerEl = document.getElementById('audioTimer');

  const videoStage = document.getElementById('videoStage');
  const videoSlots = document.getElementById('videoSlots');
  const videoPlaceholder = document.getElementById('videoPlaceholder');
  const videoUserLabel = document.getElementById('videoUserLabel');
  const btnPrevVideo = document.getElementById('btnPrevVideo');
  const btnNextVideo = document.getElementById('btnNextVideo');
  const videoMyPingWrap = document.getElementById('videoMyPingWrap');
  const videoTimerEl = document.getElementById('videoTimer');

  const controlsRow = document.getElementById('controlsRow');
  const incomingControlsRow = document.getElementById('incomingControlsRow');
  const btnAcceptCall = document.getElementById('btnAcceptCall');
  const btnAcceptCallVideo = document.getElementById('btnAcceptCallVideo');
  const btnDeclineCall = document.getElementById('btnDeclineCall');

  const btnMute = document.getElementById('btnMute');
  const btnDeafen = document.getElementById('btnDeafen');
  const btnMore = document.getElementById('btnMore');
  const moreActiveDot = document.getElementById('moreActiveDot');
  const btnLeave = document.getElementById('btnLeave');

  const moreDrawer = document.getElementById('moreDrawer');
  const btnCamera = document.getElementById('btnCamera');
  const btnScreenShare = document.getElementById('btnScreenShare');
  const btnVideoPanel = document.getElementById('btnVideoPanel');

  const settingsDrawer = document.getElementById('settingsDrawer');
  const opacitySlider = document.getElementById('opacitySlider');
  const opacityValue = document.getElementById('opacityValue');
  const btnPin = document.getElementById('btnPin');
  const shortcutsList = document.getElementById('shortcutsList');
  const btnResetShortcuts = document.getElementById('btnResetShortcuts');

  const SHORTCUT_LABELS = [
    ['toggleMute', 'Mute', 'call'],
    ['toggleDeafen', 'Deafen', 'call'],
    ['toggleCamera', 'Camera', 'call'],
    ['toggleScreenShare', 'Share Screen', 'call'],
    ['disconnect', 'Leave Call', 'call'],
    ['toggleMiniplayer', 'Miniplayer', 'window'],
    ['toggleVideoPanel', 'Toggle Video', 'window'],
    ['nextVideo', 'Next Video', 'window'],
  ];

  const GENERIC_NAME_RE =
    /^(?:voice connected|terhubung ke suara|direct messages?|pesan langsung|discord call|stream\s+\d+|video|not in call)$/i;

  let currentState = { inCall: false };
  let currentVideoMeta = { active: false, index: 0, count: 0, label: '', isOwn: false, mirrored: false, streams: [] };
  let currentSettings = {
    opacity: 1,
    pinAllDesktops: true,
    showVideo: true,
    shortcuts: {},
    settingsOpen: false,
    moreOpen: false,
  };
  let recordingKey = null;
  let receiverPc = null;
  let activeSessionId = null;
  let resyncTimer = null;
  let zeroDelayTimer = null;
  let timerInterval = null;
  let opacityRafId = null;
  let pendingOpacity = null;
  let heightSyncRafId = null;
  let lastReportedExtraHeight = null;
  let lastTimerText = '';
  let lastTimerTarget = null;
  let lastTimerActive = null;
  let pendingJoinMode = null;
  let pendingJoinTimer = null;
  const videoElementsByStreamId = new Map();
  const shortcutButtons = new Map();
  let shortcutsBuilt = false;

  // Dirty-checked DOM mutators to avoid redundant style/paint invalidations
  function setText(el, text) {
    const next = String(text);
    if (el.textContent !== next) el.textContent = next;
  }

  function setAttr(el, name, val) {
    const next = String(val);
    if (el.getAttribute(name) !== next) el.setAttribute(name, next);
  }

  function setClassName(el, cls) {
    if (el.className !== cls) el.className = cls;
  }

  function setDisplay(el, val) {
    if (el.style.display !== val) el.style.display = val;
  }

  function toggleClass(el, cls, force) {
    const shouldHave = Boolean(force);
    if (el.classList.contains(cls) !== shouldHave) {
      el.classList.toggle(cls, shouldHave);
    }
  }

  // --- Drag ONLY via Top-Center Three-Dots Button (Hand Cursor) ---
  let isDragging = false;
  btnDragHandle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    isDragging = true;
    shell.classList.add('dragging');
    try {
      btnDragHandle.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    window.miniplayerAPI.startDrag();
  });

  function endDrag() {
    if (!isDragging) return;
    isDragging = false;
    shell.classList.remove('dragging');
    window.miniplayerAPI.stopDrag();
  }
  btnDragHandle.addEventListener('pointerup', endDrag);
  btnDragHandle.addEventListener('pointercancel', endDrag);
  btnDragHandle.addEventListener('lostpointercapture', endDrag);
  window.addEventListener('blur', endDrag);

  // --- Corner Resize Handle (nwse-resize + dblclick reset) ---
  let isResizing = false;
  resizeHandle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    isResizing = true;
    shell.classList.add('resizing');
    try {
      resizeHandle.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    window.miniplayerAPI.startResize();
  });

  function endResize() {
    if (!isResizing) return;
    isResizing = false;
    shell.classList.remove('resizing');
    window.miniplayerAPI.stopResize();
  }
  resizeHandle.addEventListener('pointerup', endResize);
  resizeHandle.addEventListener('pointercancel', endResize);
  resizeHandle.addEventListener('lostpointercapture', endResize);
  window.addEventListener('blur', endResize);
  resizeHandle.addEventListener('dblclick', (e) => {
    e.preventDefault();
    window.miniplayerAPI.resetSize();
  });

  // --- Low-Latency, Session-Safe Native WebRTC Receiver ---
  function clearResyncTimer() {
    if (resyncTimer) {
      clearTimeout(resyncTimer);
      resyncTimer = null;
    }
  }

  function scheduleDebouncedResync() {
    if (resyncTimer) return;
    resyncTimer = setTimeout(() => {
      resyncTimer = null;
      window.miniplayerAPI.requestVideoResync();
    }, 350);
  }

  function syncVideoSlots() {
    const streams = Array.isArray(currentVideoMeta.streams) ? currentVideoMeta.streams : [];
    const idx = Number.isInteger(currentVideoMeta.index) ? currentVideoMeta.index : 0;
    const activeMeta = streams[idx] || null;
    const targetStreamId = activeMeta ? activeMeta.streamId : null;

    let anyActive = false;
    for (const [streamId, el] of videoElementsByStreamId.entries()) {
      const meta = streams.find((s) => s.streamId === streamId) || null;
      const isMirrored = meta
        ? Boolean(meta.mirrored)
        : videoElementsByStreamId.size === 1 && Boolean(currentVideoMeta.mirrored);
      const isActive = targetStreamId ? streamId === targetStreamId : !anyActive;

      toggleClass(el, 'mirrored', isMirrored);
      toggleClass(el, 'active', isActive);
      if (isActive) {
        anyActive = true;
        if (el.paused) el.play().catch(() => {});
      } else if (!el.paused) {
        // Release inactive video decoder pipeline while keeping slot attached
        el.pause();
      }
    }

    // Fallback: if streamId metadata hasn't matched any mounted slot yet, activate first slot
    if (!anyActive && videoElementsByStreamId.size > 0) {
      const firstEl = videoElementsByStreamId.values().next().value;
      if (firstEl) {
        toggleClass(firstEl, 'active', true);
        toggleClass(firstEl, 'mirrored', Boolean(currentVideoMeta.mirrored));
        if (firstEl.paused) firstEl.play().catch(() => {});
      }
    }

    if (receiverPc) {
      enforceZeroPlayoutDelay(receiverPc);
    }
  }

  function applyReceiverZeroDelay(receiver) {
    if (!receiver) return;
    if ('jitterBufferTarget' in receiver) {
      try {
        receiver.jitterBufferTarget = 0;
      } catch {
        // ignore
      }
    }
    if ('playoutDelayHint' in receiver) {
      try {
        receiver.playoutDelayHint = 0;
      } catch {
        // ignore
      }
    }
  }

  function enforceZeroPlayoutDelay(pc) {
    if (!pc || typeof pc.getReceivers !== 'function') return;
    for (const receiver of pc.getReceivers()) {
      applyReceiverZeroDelay(receiver);
    }
  }

  function waitForLocalIceGathering(pc, timeoutMs = 20) {
    if (
      !pc ||
      pc.iceGatheringState === 'complete' ||
      typeof pc.iceGatheringState !== 'string'
    ) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const done = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (typeof pc.removeEventListener === 'function') {
          pc.removeEventListener('icegatheringstatechange', onState);
        }
        resolve();
      };
      const onState = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
      if (typeof pc.addEventListener === 'function') {
        pc.addEventListener('icegatheringstatechange', onState);
      }
      timer = setTimeout(done, timeoutMs);
    });
  }

  function closeReceiver() {
    clearResyncTimer();
    if (zeroDelayTimer) {
      clearTimeout(zeroDelayTimer);
      zeroDelayTimer = null;
    }
    activeSessionId = null;
    if (receiverPc) {
      try {
        receiverPc.close();
      } catch {
        // ignore
      }
      receiverPc = null;
    }
    for (const el of videoElementsByStreamId.values()) {
      el.srcObject = null;
      el.remove();
    }
    videoElementsByStreamId.clear();
    videoSlots.innerHTML = '';
    videoPlaceholder.classList.remove('hidden');
  }

  window.miniplayerAPI.onWebRTCOffer(async (offer) => {
    if (!offer || typeof offer.sdp !== 'string') return;
    closeReceiver();
    const sessionId = Number.isInteger(offer.sessionId) ? offer.sessionId : null;
    activeSessionId = sessionId;

    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      receiverPc = pc;

      pc.ontrack = (event) => {
        applyReceiverZeroDelay(event.receiver);
        const stream =
          event.streams && event.streams[0]
            ? event.streams[0]
            : new MediaStream([event.track]);
        const streamId = stream.id || event.track.id || String(videoElementsByStreamId.size);
        let el = videoElementsByStreamId.get(streamId);
        if (!el) {
          el = document.createElement('video');
          el.className = 'video-feed';
          el.autoplay = true;
          el.muted = true;
          el.playsInline = true;
          el.disableRemotePlayback = true;
          const reassertZeroDelay = () => {
            if (receiverPc === pc && activeSessionId === sessionId) {
              applyReceiverZeroDelay(event.receiver);
              enforceZeroPlayoutDelay(pc);
            }
          };
          el.addEventListener('loadedmetadata', reassertZeroDelay);
          el.addEventListener('playing', reassertZeroDelay);
          videoSlots.appendChild(el);
          videoElementsByStreamId.set(streamId, el);
        }
        el.srcObject = stream;
        toggleClass(videoPlaceholder, 'hidden', true);
        syncVideoSlots();

        if (!zeroDelayTimer) {
          zeroDelayTimer = setTimeout(() => {
            zeroDelayTimer = null;
            if (receiverPc === pc && activeSessionId === sessionId) {
              enforceZeroPlayoutDelay(pc);
            }
          }, 450);
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && receiverPc === pc && activeSessionId === sessionId) {
          const json = event.candidate.toJSON ? event.candidate.toJSON() : event.candidate;
          window.miniplayerAPI.sendWebRTCIce({ sessionId, candidate: json });
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (
          receiverPc === pc &&
          (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected')
        ) {
          scheduleDebouncedResync();
        }
      };

      await pc.setRemoteDescription(
        new RTCSessionDescription({
          type: offer.type,
          sdp: offer.sdp,
        })
      );
      if (receiverPc !== pc || activeSessionId !== sessionId) return;

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForLocalIceGathering(pc, 20);
      if (receiverPc !== pc || activeSessionId !== sessionId) return;

      const answerPayload = {
        type: pc.localDescription.type,
        sdp: pc.localDescription.sdp,
      };
      if (sessionId !== null) answerPayload.sessionId = sessionId;
      window.miniplayerAPI.sendWebRTCAnswer(answerPayload);
    } catch {
      closeReceiver();
    }
  });

  window.miniplayerAPI.onWebRTCIce(async (payload) => {
    if (!receiverPc || !payload) return;
    if (
      payload.sessionId !== undefined &&
      payload.sessionId !== null &&
      activeSessionId !== null &&
      payload.sessionId !== activeSessionId
    ) {
      return;
    }
    const candidate =
      payload.candidate && typeof payload.candidate === 'object' ? payload.candidate : payload;
    try {
      await receiverPc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore
    }
  });

  window.miniplayerAPI.onWebRTCStop(() => {
    closeReceiver();
  });

  // --- UI Formatting & Lifecycle-Aware Timer ---
  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function isVideoModeActive() {
    return Boolean(
      currentSettings.showVideo &&
        currentState.inCall &&
        (currentState.visibleVideoCount || 0) > 0
    );
  }

  function updateTimer() {
    const active = Boolean(currentState.inCall && currentState.connectedAt);
    const target = isVideoModeActive() ? 'video' : 'audio';
    const text = active ? formatDuration(Date.now() - currentState.connectedAt) : '00:00';
    if (text === lastTimerText && target === lastTimerTarget && active === lastTimerActive) return;
    lastTimerText = text;
    lastTimerTarget = target;
    lastTimerActive = active;

    const targetEl = target === 'video' ? videoTimerEl : audioTimerEl;
    setText(targetEl, text);
    setDisplay(targetEl, active ? 'inline' : 'none');
  }

  function syncTimerLifecycle() {
    const shouldTick = Boolean(
      !document.hidden && currentState.inCall && currentState.connectedAt
    );
    if (shouldTick && !timerInterval) {
      timerInterval = setInterval(updateTimer, 1000);
    } else if (!shouldTick && timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    if (!document.hidden) {
      updateTimer();
    }
  }

  document.addEventListener('visibilitychange', syncTimerLifecycle);

  // Auto-fit drawer height so future UI controls never clip under overflow:hidden (ARCH-01)
  function scheduleDrawerHeightSync() {
    const openDrawer = currentSettings.settingsOpen
      ? settingsDrawer
      : currentSettings.moreOpen
      ? moreDrawer
      : null;
    if (!openDrawer) {
      lastReportedExtraHeight = null;
      return;
    }
    if (heightSyncRafId !== null) return;
    heightSyncRafId = requestAnimationFrame(() => {
      heightSyncRafId = null;
      const targetDrawer = currentSettings.settingsOpen
        ? settingsDrawer
        : currentSettings.moreOpen
        ? moreDrawer
        : null;
      if (!targetDrawer || targetDrawer.classList.contains('hidden')) return;
      const measured = Math.ceil(Math.max(targetDrawer.scrollHeight, targetDrawer.offsetHeight)) + 4;
      if (measured > 0 && measured !== lastReportedExtraHeight) {
        lastReportedExtraHeight = measured;
        window.miniplayerAPI.syncContentHeight(measured);
      }
    });
  }

  if (typeof ResizeObserver === 'function') {
    const drawerResizeObserver = new ResizeObserver(() => {
      scheduleDrawerHeightSync();
    });
    drawerResizeObserver.observe(settingsDrawer);
    drawerResizeObserver.observe(moreDrawer);
  }

  function formatAcceleratorForDisplay(accel) {
    return String(accel || '')
      .replace(/CommandOrControl/g, 'Ctrl')
      .split('+')
      .map((token) => {
        if (token === 'ArrowRight' || token === 'Right') return '→';
        if (token === 'ArrowLeft' || token === 'Left') return '←';
        if (token === 'ArrowUp' || token === 'Up') return '↑';
        if (token === 'ArrowDown' || token === 'Down') return '↓';
        return token;
      })
      .join('+');
  }

  function syncOpacitySliderVisual(pct) {
    const clampedPct = Math.max(30, Math.min(100, Number.isFinite(pct) ? pct : 100));
    const trackPct = Math.max(0, Math.min(100, Math.round(((clampedPct - 30) / 70) * 100)));
    opacitySlider.style.setProperty('--slider-pct', `${trackPct}%`);
  }

  function buildAcceleratorFromEvent(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');

    const key = e.key;
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;
    if (parts.length === 0) return null;

    const normalized =
      key.length === 1
        ? key.toUpperCase()
        : key === ' '
        ? 'Space'
        : key.replace(/^Arrow/, '');
    parts.push(normalized);
    return parts.join('+');
  }

  function ensureShortcutsBuilt() {
    if (shortcutsBuilt) return;
    shortcutsBuilt = true;
    const frag = document.createDocumentFragment();
    let prevGroup = null;
    for (const [key, label, group] of SHORTCUT_LABELS) {
      if (prevGroup && group !== prevGroup) {
        const divider = document.createElement('div');
        divider.className = 'shortcut-divider';
        divider.setAttribute('role', 'separator');
        frag.appendChild(divider);
      }
      prevGroup = group;

      const row = document.createElement('div');
      row.className = 'shortcut-row';
      row.setAttribute('role', 'listitem');

      const nameSpan = document.createElement('span');
      nameSpan.textContent = label;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'shortcut-key-btn';
      btn.addEventListener('click', () => {
        recordingKey = recordingKey === key ? null : key;
        renderSettingsDrawer();
      });

      row.appendChild(nameSpan);
      row.appendChild(btn);
      frag.appendChild(row);
      shortcutButtons.set(key, { btn, label });
    }
    shortcutsList.appendChild(frag);
  }

  function renderSettingsDrawer() {
    const open = Boolean(currentSettings.settingsOpen);
    toggleClass(settingsDrawer, 'hidden', !open);
    toggleClass(btnSettings, 'active', open);
    if (!open) return;

    const pct = Math.round((currentSettings.opacity ?? 1) * 100);
    if (opacitySlider.value !== String(pct)) opacitySlider.value = String(pct);
    setText(opacityValue, `${pct}%`);
    syncOpacitySliderVisual(pct);

    const isPinned = Boolean(currentSettings.pinAllDesktops);
    toggleClass(btnPin, 'active', isPinned);
    setAttr(btnPin, 'aria-checked', isPinned ? 'true' : 'false');

    ensureShortcutsBuilt();
    for (const [key] of SHORTCUT_LABELS) {
      const entry = shortcutButtons.get(key);
      if (!entry) continue;
      const { btn, label } = entry;
      const isRec = recordingKey === key;
      toggleClass(btn, 'recording', isRec);
      const displayAccel = formatAcceleratorForDisplay(currentSettings.shortcuts[key]);
      const nextText = isRec ? 'Press keys…' : displayAccel;
      setText(btn, nextText);
      setAttr(
        btn,
        'title',
        isRec ? 'Press desired keys or Esc to cancel' : 'Click to change shortcut'
      );
      setAttr(
        btn,
        'aria-label',
        isRec
          ? `Recording shortcut for ${label}, press keys or Escape to cancel`
          : `${label} shortcut: ${displayAccel}, click to change`
      );
    }
  }

  window.addEventListener('keydown', (e) => {
    if (!recordingKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      recordingKey = null;
      renderSettingsDrawer();
      return;
    }
    const accel = buildAcceleratorFromEvent(e);
    if (!accel) return;
    const targetKey = recordingKey;
    recordingKey = null;
    window.miniplayerAPI.updateShortcut(targetKey, accel);
    renderSettingsDrawer();
  });

  function cleanName(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    return GENERIC_NAME_RE.test(trimmed) ? '' : trimmed;
  }

  function render() {
    const showStage = isVideoModeActive();
    const isIncoming = Boolean(currentState.incomingCall && !currentState.inCall);
    const isRinging = Boolean(isIncoming && currentState.hasIncomingDeclineButton);

    toggleClass(shell, 'has-video', showStage);
    toggleClass(shell, 'in-call', Boolean(currentState.inCall));
    toggleClass(shell, 'incoming-call', isIncoming);
    toggleClass(shell, 'incoming-ringing', isRinging);
    toggleClass(incomingDot, 'hidden', !isIncoming);

    // Real peer / channel name (never "Direct Messages" or "Stream 1/2")
    const activeStreamMeta =
      Array.isArray(currentVideoMeta.streams) && Number.isInteger(currentVideoMeta.index)
        ? currentVideoMeta.streams[currentVideoMeta.index]
        : null;
    const isOwnVideo = Boolean(
      activeStreamMeta && activeStreamMeta.isOwn !== undefined
        ? activeStreamMeta.isOwn
        : currentVideoMeta.isOwn
    );
    const channelLabel = cleanName(currentState.channelName);
    const streamLabel = cleanName(
      (activeStreamMeta && activeStreamMeta.label) || currentVideoMeta.label
    );
    if (!showStage) {
      if (isIncoming) {
        setText(channelNameEl, cleanName(currentState.incomingCallerName) || 'Incoming Call');
      } else {
        const audioLabel = channelLabel || (isOwnVideo ? '' : streamLabel);
        setText(channelNameEl, currentState.inCall ? audioLabel || 'Discord Call' : 'Not in call');
      }
    } else {
      const videoLabel = isOwnVideo ? streamLabel || 'You' : streamLabel || channelLabel;
      setText(videoUserLabel, videoLabel);
      toggleClass(videoUserLabel, 'hidden', !videoLabel);
    }

    // Single connection indicator (OUR OWN ping only)
    const myLevel = currentState.myPingLevel || 'unknown';
    const myPingText =
      currentState.myPingMs !== null && currentState.myPingMs !== undefined
        ? `My Ping: ${currentState.myPingMs} ms`
        : currentState.inCall
        ? 'My Ping: Connected (reading…)'
        : 'My Ping: --';

    if (showStage) {
      setClassName(videoMyPingWrap, `wifi-badge video-ping-badge ${myLevel}`);
      setAttr(videoMyPingWrap, 'data-tooltip', myPingText);
      setAttr(videoMyPingWrap, 'aria-label', myPingText);
    } else {
      setClassName(audioMyPingWrap, `wifi-badge audio-ping-badge ${myLevel}`);
      setAttr(audioMyPingWrap, 'data-tooltip', myPingText);
      setAttr(audioMyPingWrap, 'aria-label', myPingText);
    }

    // Video Stage & instant per-slot view switch (>1 remote video only)
    toggleClass(videoStage, 'hidden', !showStage);
    if (showStage) {
      syncVideoSlots();
      const count = currentVideoMeta.count || currentState.visibleVideoCount || 0;
      toggleClass(btnPrevVideo, 'hidden', count <= 1);
      toggleClass(btnNextVideo, 'hidden', count <= 1);
    }

    // Switch between Incoming Call controls vs normal Call controls
    if (!isIncoming || currentState.inCall) {
      clearPendingJoin();
    }
    toggleClass(controlsRow, 'hidden', isIncoming);
    toggleClass(incomingControlsRow, 'hidden', !isIncoming);
    toggleClass(btnAcceptCallVideo, 'hidden', !currentState.hasIncomingVideoButton);
    toggleClass(btnDeclineCall, 'hidden', !currentState.hasIncomingDeclineButton);
    toggleClass(btnAcceptCall, 'joining', isIncoming && pendingJoinMode === 'voice');
    toggleClass(btnAcceptCallVideo, 'joining', isIncoming && pendingJoinMode === 'video');
    setAttr(btnAcceptCall, 'aria-busy', isIncoming && pendingJoinMode === 'voice' ? 'true' : 'false');
    setAttr(btnAcceptCallVideo, 'aria-busy', isIncoming && pendingJoinMode === 'video' ? 'true' : 'false');
    const isJoining = isIncoming && pendingJoinMode !== null;
    if (btnAcceptCall.disabled !== isJoining) btnAcceptCall.disabled = isJoining;
    if (btnAcceptCallVideo.disabled !== isJoining) btnAcceptCallVideo.disabled = isJoining;

    // Main controls (Mute, Deafen, More ⋮, Leave)
    toggleClass(btnMute, 'is-off', Boolean(currentState.muted));
    toggleClass(btnMute, 'active-danger', Boolean(currentState.muted));

    toggleClass(btnDeafen, 'is-off', Boolean(currentState.deafened));
    toggleClass(btnDeafen, 'active-danger', Boolean(currentState.deafened));

    const moreOpen = !isIncoming && Boolean(currentSettings.moreOpen);
    toggleClass(moreDrawer, 'hidden', !moreOpen);
    toggleClass(btnMore, 'open', moreOpen);
    const hasActiveMedia = Boolean(currentState.cameraOn || currentState.screenSharing);
    toggleClass(moreActiveDot, 'hidden', !hasActiveMedia);

    // Media dropdown buttons (Camera, Share Screen, Video Panel)
    if (moreOpen) {
      const camOff = !currentState.cameraOn;
      toggleClass(btnCamera, 'is-off', camOff);
      toggleClass(btnCamera, 'active-good', Boolean(currentState.cameraOn));

      toggleClass(btnScreenShare, 'active-good', Boolean(currentState.screenSharing));

      const videoHidden = !currentSettings.showVideo;
      toggleClass(btnVideoPanel, 'is-off', videoHidden);
      toggleClass(btnVideoPanel, 'active-danger', videoHidden);
    }

    renderSettingsDrawer();
    scheduleDrawerHeightSync();
    syncTimerLifecycle();
  }

  function clearPendingJoin() {
    pendingJoinMode = null;
    if (pendingJoinTimer) {
      clearTimeout(pendingJoinTimer);
      pendingJoinTimer = null;
    }
  }

  function triggerJoinAction(mode, actionName) {
    if (pendingJoinMode !== null) return;
    pendingJoinMode = mode;
    if (pendingJoinTimer) clearTimeout(pendingJoinTimer);
    pendingJoinTimer = setTimeout(() => {
      pendingJoinTimer = null;
      if (pendingJoinMode !== null) {
        pendingJoinMode = null;
        render();
      }
    }, 3000);
    render();
    window.miniplayerAPI.sendAction(actionName);
  }

  // Event listeners
  btnAcceptCall.addEventListener('click', () => triggerJoinAction('voice', 'accept-call'));
  btnAcceptCallVideo.addEventListener('click', () =>
    triggerJoinAction('video', 'accept-call-video')
  );
  btnDeclineCall.addEventListener('click', () => {
    clearPendingJoin();
    window.miniplayerAPI.sendAction('decline-call');
  });

  btnMute.addEventListener('click', () => window.miniplayerAPI.sendAction('toggle-mute'));
  btnDeafen.addEventListener('click', () => window.miniplayerAPI.sendAction('toggle-deafen'));
  btnMore.addEventListener('click', () =>
    window.miniplayerAPI.setMoreOpen(!currentSettings.moreOpen)
  );
  btnLeave.addEventListener('click', () => window.miniplayerAPI.sendAction('disconnect'));

  btnCamera.addEventListener('click', () => window.miniplayerAPI.sendAction('toggle-camera'));
  btnScreenShare.addEventListener('click', () =>
    window.miniplayerAPI.sendAction('toggle-screenshare')
  );
  btnVideoPanel.addEventListener('click', () =>
    window.miniplayerAPI.setShowVideo(!currentSettings.showVideo)
  );

  btnSettings.addEventListener('click', () =>
    window.miniplayerAPI.setSettingsOpen(!currentSettings.settingsOpen)
  );
  btnFocus.addEventListener('click', () => window.miniplayerAPI.sendAction('focus-discord'));
  btnHide.addEventListener('click', () => window.miniplayerAPI.sendAction('hide'));

  btnResetShortcuts.addEventListener('click', () => {
    recordingKey = null;
    window.miniplayerAPI.resetShortcuts();
  });

  btnPrevVideo.addEventListener('click', () => window.miniplayerAPI.switchVideo(-1));
  btnNextVideo.addEventListener('click', () => window.miniplayerAPI.switchVideo(1));
  btnPin.addEventListener('click', () =>
    window.miniplayerAPI.setPinAllDesktops(!currentSettings.pinAllDesktops)
  );

  function flushOpacityIpc() {
    opacityRafId = null;
    if (pendingOpacity === null) return;
    const val = pendingOpacity;
    pendingOpacity = null;
    window.miniplayerAPI.setOpacity(val);
  }

  opacitySlider.addEventListener('input', () => {
    const pct = Number(opacitySlider.value);
    const nextOpacity = pct / 100;
    currentSettings.opacity = nextOpacity;
    setText(opacityValue, `${pct}%`);
    syncOpacitySliderVisual(pct);
    pendingOpacity = nextOpacity;
    if (opacityRafId === null) {
      opacityRafId = requestAnimationFrame(flushOpacityIpc);
    }
  });

  opacitySlider.addEventListener('change', () => {
    if (opacityRafId !== null) {
      cancelAnimationFrame(opacityRafId);
      opacityRafId = null;
    }
    if (pendingOpacity !== null) {
      flushOpacityIpc();
    }
  });

  window.miniplayerAPI.onState((payload) => {
    if (!payload) return;
    if (payload.callState) currentState = { ...currentState, ...payload.callState };
    if (payload.videoMeta) currentVideoMeta = { ...currentVideoMeta, ...payload.videoMeta };
    if (payload.settings) currentSettings = { ...currentSettings, ...payload.settings };
    render();
  });

  window.miniplayerAPI.requestState();
  render();
})();
