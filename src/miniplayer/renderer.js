(function () {
  const shell = document.getElementById('shell');
  const btnDragHandle = document.getElementById('btnDragHandle');
  const resizeHandle = document.getElementById('resizeHandle');
  const channelNameEl = document.getElementById('channelName');
  const subtitleEl = document.getElementById('subtitle');
  const timerEl = document.getElementById('timer');
  const myPingWrap = document.getElementById('myPingWrap');
  const peerPingWrap = document.getElementById('peerPingWrap');

  const videoStage = document.getElementById('videoStage');
  const videoFeed = document.getElementById('videoFeed');
  const videoPlaceholder = document.getElementById('videoPlaceholder');
  const videoLabel = document.getElementById('videoLabel');
  const btnPrevVideo = document.getElementById('btnPrevVideo');
  const btnNextVideo = document.getElementById('btnNextVideo');
  const btnOwnVideo = document.getElementById('btnOwnVideo');
  const btnFit = document.getElementById('btnFit');

  const btnSettings = document.getElementById('btnSettings');
  const btnShortcuts = document.getElementById('btnShortcuts');
  const btnFocus = document.getElementById('btnFocus');
  const btnCompact = document.getElementById('btnCompact');
  const btnHide = document.getElementById('btnHide');

  const btnMute = document.getElementById('btnMute');
  const btnDeafen = document.getElementById('btnDeafen');
  const btnCamera = document.getElementById('btnCamera');
  const btnScreenShare = document.getElementById('btnScreenShare');
  const btnVideoPanel = document.getElementById('btnVideoPanel');
  const btnLeave = document.getElementById('btnLeave');

  const settingsDrawer = document.getElementById('settingsDrawer');
  const opacitySlider = document.getElementById('opacitySlider');
  const opacityValue = document.getElementById('opacityValue');
  const btnOwnVideoInline = document.getElementById('btnOwnVideoInline');
  const btnPin = document.getElementById('btnPin');

  const shortcutsDrawer = document.getElementById('shortcutsDrawer');
  const shortcutsList = document.getElementById('shortcutsList');
  const btnResetShortcuts = document.getElementById('btnResetShortcuts');

  const SHORTCUT_LABELS = [
    ['toggleMiniplayer', 'Toggle Miniplayer'],
    ['toggleMute', 'Mute / Unmute'],
    ['toggleDeafen', 'Deafen / Undeafen'],
    ['toggleCamera', 'Camera On / Off'],
    ['toggleScreenShare', 'Share Screen'],
    ['toggleVideoPanel', 'Show / Hide Video'],
    ['toggleOwnVideo', 'Show / Hide Own Cam'],
    ['nextVideo', 'Next Video Feed'],
    ['disconnect', 'Leave Call'],
  ];

  let currentState = { inCall: false };
  let currentVideoMeta = { active: false, index: 0, count: 0, label: '', isOwn: false };
  let currentSettings = {
    opacity: 0.94,
    compact: false,
    pinAllDesktops: true,
    showVideo: true,
    hideOwnVideo: false,
    videoFit: 'cover',
    shortcuts: {},
    settingsOpen: false,
    shortcutsOpen: false,
  };
  let recordingKey = null;
  let receiverPc = null;

  // --- Drag ONLY via Three-Dots Button (Hand Cursor) ---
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

  // --- Low-Latency, Real-Time Native WebRTC Receiver ---
  function closeReceiver() {
    if (receiverPc) {
      try {
        receiverPc.close();
      } catch {
        // ignore
      }
      receiverPc = null;
    }
    if (videoFeed.srcObject) {
      videoFeed.srcObject = null;
    }
    videoPlaceholder.classList.remove('hidden');
  }

  function applyRemoteBandwidthSdp(sdp) {
    if (!sdp || typeof sdp !== 'string') return sdp;
    if (/^b=AS:/m.test(sdp)) return sdp;
    return sdp.replace(/(m=video [^\r\n]+\r\nc=IN [^\r\n]+\r\n)/, '$1b=AS:15000\r\n');
  }

  window.miniplayerAPI.onWebRTCOffer(async (offer) => {
    closeReceiver();
    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      receiverPc = pc;

      pc.ontrack = (event) => {
        // Zero jitter buffer & zero playout delay so video stays real-time synced with Discord
        if (event.receiver) {
          if ('jitterBufferTarget' in event.receiver) {
            try {
              event.receiver.jitterBufferTarget = 0;
            } catch {
              // ignore
            }
          }
          if ('playoutDelayHint' in event.receiver) {
            try {
              event.receiver.playoutDelayHint = 0;
            } catch {
              // ignore
            }
          }
        }
        if (event.streams && event.streams[0]) {
          videoFeed.srcObject = event.streams[0];
        } else {
          videoFeed.srcObject = new MediaStream([event.track]);
        }
        videoFeed.play().catch(() => {});
        videoPlaceholder.classList.add('hidden');
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          window.miniplayerAPI.sendWebRTCIce(
            event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
          );
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (receiverPc === pc && (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected')) {
          window.miniplayerAPI.requestVideoResync();
        }
      };

      await pc.setRemoteDescription(
        new RTCSessionDescription({
          type: offer.type,
          sdp: applyRemoteBandwidthSdp(offer.sdp),
        })
      );
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      window.miniplayerAPI.sendWebRTCAnswer({
        type: pc.localDescription.type,
        sdp: pc.localDescription.sdp,
      });
    } catch {
      closeReceiver();
    }
  });

  window.miniplayerAPI.onWebRTCIce(async (candidate) => {
    if (!receiverPc || !candidate) return;
    try {
      await receiverPc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore
    }
  });

  window.miniplayerAPI.onWebRTCStop(() => {
    closeReceiver();
  });

  // --- UI Formatting & Rendering ---
  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function updateTimer() {
    if (currentState.inCall && currentState.connectedAt) {
      timerEl.textContent = formatDuration(Date.now() - currentState.connectedAt);
      timerEl.style.display = 'inline';
    } else {
      timerEl.textContent = '00:00';
      timerEl.style.display = 'none';
    }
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

  function renderShortcutsDrawer() {
    shortcutsDrawer.classList.toggle('hidden', !currentSettings.shortcutsOpen);
    btnShortcuts.classList.toggle('active', Boolean(currentSettings.shortcutsOpen));
    if (!currentSettings.shortcutsOpen) return;

    shortcutsList.innerHTML = '';
    for (const [key, label] of SHORTCUT_LABELS) {
      const row = document.createElement('div');
      row.className = 'shortcut-row';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = label;

      const btn = document.createElement('button');
      btn.className = 'shortcut-key-btn';
      if (recordingKey === key) {
        btn.classList.add('recording');
        btn.textContent = 'Tekan tombol…';
      } else {
        btn.textContent = formatAcceleratorForDisplay(currentSettings.shortcuts[key]);
      }

      btn.addEventListener('click', () => {
        recordingKey = recordingKey === key ? null : key;
        renderShortcutsDrawer();
      });

      row.appendChild(nameSpan);
      row.appendChild(btn);
      shortcutsList.appendChild(row);
    }
  }

  window.addEventListener('keydown', (e) => {
    if (!recordingKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      recordingKey = null;
      renderShortcutsDrawer();
      return;
    }
    const accel = buildAcceleratorFromEvent(e);
    if (!accel) return;
    const targetKey = recordingKey;
    recordingKey = null;
    window.miniplayerAPI.updateShortcut(targetKey, accel);
    renderShortcutsDrawer();
  });

  function render() {
    shell.classList.toggle('compact', Boolean(currentSettings.compact));

    // Channel text
    channelNameEl.textContent = currentState.inCall
      ? currentState.channelName || 'Voice Connected'
      : 'Not in call';
    subtitleEl.textContent = currentState.inCall
      ? currentState.subtitle || 'Discord Call'
      : 'Ctrl+Shift+M to toggle';

    // My Ping WiFi (header)
    const myLevel = currentState.myPingLevel || 'unknown';
    myPingWrap.className = `wifi-badge ${myLevel}`;
    myPingWrap.title =
      currentState.myPingMs !== null && currentState.myPingMs !== undefined
        ? `My Ping: ${currentState.myPingMs} ms`
        : currentState.inCall
        ? 'My Ping: Connected'
        : 'My Ping: --';

    // Peer Ping WiFi (top-left corner of video stage)
    const peerLevel = currentState.peerQualityLevel || 'unknown';
    peerPingWrap.className = `wifi-badge peer-ping-corner ${peerLevel}`;
    peerPingWrap.title = currentState.inCall
      ? `Peer Connection: ${currentState.peerQualityLabel || 'Good'}`
      : 'Peer Connection: --';

    // Video stage visibility (remains visible in compact mode when video is active)
    const showStage =
      currentSettings.showVideo &&
      currentState.inCall &&
      (currentState.visibleVideoCount || 0) > 0;
    shell.classList.toggle('has-video', showStage);
    videoStage.classList.toggle('hidden', !showStage);
    videoFeed.className = `video-feed ${currentSettings.videoFit === 'contain' ? 'contain' : 'cover'}`;
    btnFit.textContent = currentSettings.videoFit === 'contain' ? 'Contain' : 'Cover';

    const count = currentVideoMeta.count || currentState.visibleVideoCount || 0;
    const labelText = currentVideoMeta.label || 'Stream';
    videoLabel.textContent =
      count > 1 ? `${labelText} (${currentVideoMeta.index + 1}/${count})` : labelText;
    btnPrevVideo.classList.toggle('hidden', count <= 1);
    btnNextVideo.classList.toggle('hidden', count <= 1);
    btnOwnVideo.classList.toggle('active', !currentSettings.hideOwnVideo);
    btnOwnVideo.textContent = currentSettings.hideOwnVideo ? 'Self Off' : 'Self On';

    // Slashed dual-state buttons
    btnMute.classList.toggle('is-off', Boolean(currentState.muted));
    btnMute.classList.toggle('active-danger', Boolean(currentState.muted));

    btnDeafen.classList.toggle('is-off', Boolean(currentState.deafened));
    btnDeafen.classList.toggle('active-danger', Boolean(currentState.deafened));

    const camOff = !currentState.cameraOn;
    btnCamera.classList.toggle('is-off', camOff);
    btnCamera.classList.toggle('active-good', Boolean(currentState.cameraOn));

    btnScreenShare.classList.toggle('active-good', Boolean(currentState.screenSharing));

    const videoHidden = !currentSettings.showVideo;
    btnVideoPanel.classList.toggle('is-off', videoHidden);
    btnVideoPanel.classList.toggle('active-danger', videoHidden);

    // Settings dropdown drawer
    settingsDrawer.classList.toggle('hidden', !currentSettings.settingsOpen);
    btnSettings.classList.toggle('active', Boolean(currentSettings.settingsOpen));

    const pct = Math.round((currentSettings.opacity ?? 0.94) * 100);
    opacitySlider.value = String(pct);
    opacityValue.textContent = `${pct}%`;

    btnOwnVideoInline.classList.toggle('active', !currentSettings.hideOwnVideo);
    btnOwnVideoInline.textContent = currentSettings.hideOwnVideo ? 'Self Off' : 'Self On';

    btnPin.classList.toggle('active', Boolean(currentSettings.pinAllDesktops));
    btnPin.textContent = currentSettings.pinAllDesktops ? 'All Desk' : '1 Desk';

    renderShortcutsDrawer();
    updateTimer();
  }

  // Event listeners
  btnMute.addEventListener('click', () => window.miniplayerAPI.sendAction('toggle-mute'));
  btnDeafen.addEventListener('click', () => window.miniplayerAPI.sendAction('toggle-deafen'));
  btnCamera.addEventListener('click', () => window.miniplayerAPI.sendAction('toggle-camera'));
  btnScreenShare.addEventListener('click', () =>
    window.miniplayerAPI.sendAction('toggle-screenshare')
  );
  btnVideoPanel.addEventListener('click', () =>
    window.miniplayerAPI.setShowVideo(!currentSettings.showVideo)
  );
  btnLeave.addEventListener('click', () => window.miniplayerAPI.sendAction('disconnect'));

  btnSettings.addEventListener('click', () =>
    window.miniplayerAPI.setSettingsOpen(!currentSettings.settingsOpen)
  );
  btnFocus.addEventListener('click', () => window.miniplayerAPI.sendAction('focus-discord'));
  btnCompact.addEventListener('click', () =>
    window.miniplayerAPI.setCompact(!currentSettings.compact)
  );
  btnHide.addEventListener('click', () => window.miniplayerAPI.sendAction('hide'));
  btnShortcuts.addEventListener('click', () =>
    window.miniplayerAPI.setShortcutsOpen(!currentSettings.shortcutsOpen)
  );
  btnResetShortcuts.addEventListener('click', () => {
    recordingKey = null;
    window.miniplayerAPI.resetShortcuts();
  });

  btnPrevVideo.addEventListener('click', () => window.miniplayerAPI.switchVideo(-1));
  btnNextVideo.addEventListener('click', () => window.miniplayerAPI.switchVideo(1));
  btnFit.addEventListener('click', () =>
    window.miniplayerAPI.setVideoFit(currentSettings.videoFit === 'contain' ? 'cover' : 'contain')
  );
  btnOwnVideo.addEventListener('click', () =>
    window.miniplayerAPI.setHideOwnVideo(!currentSettings.hideOwnVideo)
  );
  btnOwnVideoInline.addEventListener('click', () =>
    window.miniplayerAPI.setHideOwnVideo(!currentSettings.hideOwnVideo)
  );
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

  setInterval(updateTimer, 1000);
  window.miniplayerAPI.requestState();
  render();
})();
