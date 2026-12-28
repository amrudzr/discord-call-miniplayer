(function () {
  const shell = document.getElementById('shell');
  const btnDragHandle = document.getElementById('btnDragHandle');
  const resizeHandle = document.getElementById('resizeHandle');

  const btnSettings = document.getElementById('btnSettings');
  const btnFocus = document.getElementById('btnFocus');
  const btnHide = document.getElementById('btnHide');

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
    ['toggleMiniplayer', 'Toggle Miniplayer'],
    ['toggleMute', 'Mute / Unmute'],
    ['toggleDeafen', 'Deafen / Undeafen'],
    ['toggleCamera', 'Camera On / Off'],
    ['toggleScreenShare', 'Share Screen'],
    ['toggleVideoPanel', 'Show / Hide Video'],
    ['nextVideo', 'Next Video Feed'],
    ['disconnect', 'Leave Call'],
  ];

  const GENERIC_NAME_RE =
    /^(?:voice connected|terhubung ke suara|direct messages?|pesan langsung|discord call|stream\s+\d+|video|not in call)$/i;

  let currentState = { inCall: false };
  let currentVideoMeta = { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
  let currentSettings = {
    opacity: 0.94,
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
  const videoElementsByStreamId = new Map();
  const shortcutButtons = new Map();
  let shortcutsBuilt = false;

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

      el.classList.toggle('mirrored', isMirrored);
      el.classList.toggle('active', isActive);
      if (isActive) anyActive = true;
    }

    // Fallback: if streamId metadata hasn't matched any mounted slot yet, activate first slot
    if (!anyActive && videoElementsByStreamId.size > 0) {
      const firstEl = videoElementsByStreamId.values().next().value;
      if (firstEl) {
        firstEl.classList.add('active');
        firstEl.classList.toggle('mirrored', Boolean(currentVideoMeta.mirrored));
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
        el.play().catch(() => {});
        videoPlaceholder.classList.add('hidden');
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

  function updateTimer() {
    const active = Boolean(currentState.inCall && currentState.connectedAt);
    const text = active ? formatDuration(Date.now() - currentState.connectedAt) : '00:00';
    audioTimerEl.textContent = text;
    videoTimerEl.textContent = text;
    audioTimerEl.style.display = active ? 'inline' : 'none';
    videoTimerEl.style.display = active ? 'inline' : 'none';
  }

  function syncTimerLifecycle() {
    const shouldTick = Boolean(currentState.inCall && currentState.connectedAt);
    if (shouldTick && !timerInterval) {
      timerInterval = setInterval(updateTimer, 1000);
    } else if (!shouldTick && timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    updateTimer();
  }

  function formatAcceleratorForDisplay(accel) {
    return String(accel || '')
      .replace(/CommandOrControl/g, 'Ctrl')
      .replace(/ArrowRight/g, 'Right');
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
    for (const [key, label] of SHORTCUT_LABELS) {
      const row = document.createElement('div');
      row.className = 'shortcut-row';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = label;

      const btn = document.createElement('button');
      btn.className = 'shortcut-key-btn';
      btn.addEventListener('click', () => {
        recordingKey = recordingKey === key ? null : key;
        renderSettingsDrawer();
      });

      row.appendChild(nameSpan);
      row.appendChild(btn);
      frag.appendChild(row);
      shortcutButtons.set(key, btn);
    }
    shortcutsList.appendChild(frag);
  }

  function renderSettingsDrawer() {
    const open = Boolean(currentSettings.settingsOpen);
    settingsDrawer.classList.toggle('hidden', !open);
    btnSettings.classList.toggle('active', open);
    if (!open) return;

    const pct = Math.round((currentSettings.opacity ?? 0.94) * 100);
    opacitySlider.value = String(pct);
    opacityValue.textContent = `${pct}%`;

    btnPin.classList.toggle('active', Boolean(currentSettings.pinAllDesktops));
    btnPin.textContent = currentSettings.pinAllDesktops ? 'All Desk' : '1 Desk';

    ensureShortcutsBuilt();
    for (const [key] of SHORTCUT_LABELS) {
      const btn = shortcutButtons.get(key);
      if (!btn) continue;
      const isRec = recordingKey === key;
      btn.classList.toggle('recording', isRec);
      const nextText = isRec
        ? 'Tekan tombol…'
        : formatAcceleratorForDisplay(currentSettings.shortcuts[key]);
      if (btn.textContent !== nextText) {
        btn.textContent = nextText;
      }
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
    const showStage =
      currentSettings.showVideo &&
      currentState.inCall &&
      (currentState.visibleVideoCount || 0) > 0;

    shell.classList.toggle('has-video', showStage);

    // Real peer / channel name (never "Direct Messages" or "Stream 1/2")
    const peerLabel = cleanName(currentVideoMeta.label) || cleanName(currentState.channelName);
    channelNameEl.textContent = currentState.inCall
      ? peerLabel || 'Discord Call'
      : 'Not in call';

    videoUserLabel.textContent = peerLabel;
    videoUserLabel.classList.toggle('hidden', !peerLabel);

    // Single connection indicator (OUR OWN ping only)
    const myLevel = currentState.myPingLevel || 'unknown';
    const myPingText =
      currentState.myPingMs !== null && currentState.myPingMs !== undefined
        ? `My Ping: ${currentState.myPingMs} ms`
        : currentState.inCall
        ? 'My Ping: Connected (reading…)'
        : 'My Ping: --';

    audioMyPingWrap.className = `wifi-badge audio-ping-badge ${myLevel}`;
    audioMyPingWrap.setAttribute('data-tooltip', myPingText);
    audioMyPingWrap.setAttribute('aria-label', myPingText);

    videoMyPingWrap.className = `wifi-badge video-ping-badge ${myLevel}`;
    videoMyPingWrap.setAttribute('data-tooltip', myPingText);
    videoMyPingWrap.setAttribute('aria-label', myPingText);

    // Video Stage & instant per-slot view switch (>1 remote video only)
    videoStage.classList.toggle('hidden', !showStage);
    if (showStage) {
      syncVideoSlots();
    }
    const count = currentVideoMeta.count || currentState.visibleVideoCount || 0;
    btnPrevVideo.classList.toggle('hidden', count <= 1);
    btnNextVideo.classList.toggle('hidden', count <= 1);

    // Main controls (Mute, Deafen, More ⋮, Leave)
    btnMute.classList.toggle('is-off', Boolean(currentState.muted));
    btnMute.classList.toggle('active-danger', Boolean(currentState.muted));

    btnDeafen.classList.toggle('is-off', Boolean(currentState.deafened));
    btnDeafen.classList.toggle('active-danger', Boolean(currentState.deafened));

    const moreOpen = Boolean(currentSettings.moreOpen);
    moreDrawer.classList.toggle('hidden', !moreOpen);
    btnMore.classList.toggle('open', moreOpen);
    const hasActiveMedia = Boolean(currentState.cameraOn || currentState.screenSharing);
    moreActiveDot.classList.toggle('hidden', !hasActiveMedia);

    // Media dropdown buttons (Camera, Share Screen, Video Panel)
    const camOff = !currentState.cameraOn;
    btnCamera.classList.toggle('is-off', camOff);
    btnCamera.classList.toggle('active-good', Boolean(currentState.cameraOn));

    btnScreenShare.classList.toggle('active-good', Boolean(currentState.screenSharing));

    const videoHidden = !currentSettings.showVideo;
    btnVideoPanel.classList.toggle('is-off', videoHidden);
    btnVideoPanel.classList.toggle('active-danger', videoHidden);

    renderSettingsDrawer();
    syncTimerLifecycle();
  }

  // Event listeners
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

  opacitySlider.addEventListener('input', () => {
    const pct = Number(opacitySlider.value);
    opacityValue.textContent = `${pct}%`;
    window.miniplayerAPI.setOpacity(pct / 100);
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
