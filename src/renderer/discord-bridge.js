(function () {
  if (window.__DISCORD_MINIPLAYER_BRIDGE_VERSION__ === 3) return;
  window.__DISCORD_MINIPLAYER_BRIDGE_VERSION__ = 3;

  let connectedAt = null;
  let lastInCall = false;
  let rtcStoreRef = null;
  let rtcStoreAttempted = false;

  // Low-memory, high-quality local WebRTC sender state
  let senderPc = null;
  let videoSender = null;
  let activeVideoKey = null;
  let signalingQueue = [];
  let peerDropHistory = new WeakMap();

  function findButtonByAriaLabel(patterns) {
    const buttons = document.querySelectorAll('button[aria-label], [role="button"][aria-label]');
    for (const btn of buttons) {
      const label = (btn.getAttribute('aria-label') || '').trim();
      for (const pattern of patterns) {
        if (pattern.test(label)) return btn;
      }
    }
    return null;
  }

  function findDisconnectButton() {
    return findButtonByAriaLabel([
      /^disconnect$/i,
      /^leave call$/i,
      /^putuskan sambungan$/i,
      /^keluar dari panggilan$/i,
    ]);
  }

  function findMuteButton() {
    return findButtonByAriaLabel([
      /^mute$/i,
      /^unmute$/i,
      /^bisukan$/i,
      /^bunyikan$/i,
      /^aktifkan suara$/i,
    ]);
  }

  function findDeafenButton() {
    return findButtonByAriaLabel([
      /^deafen$/i,
      /^undeafen$/i,
      /^tulikan$/i,
      /^batal tulikan$/i,
    ]);
  }

  function findCameraButton() {
    return findButtonByAriaLabel([
      /^turn on camera$/i,
      /^turn off camera$/i,
      /^start video$/i,
      /^stop video$/i,
      /^aktifkan kamera$/i,
      /^matikan kamera$/i,
      /^nyalakan kamera$/i,
    ]);
  }

  function findStopStreamingButton() {
    return findButtonByAriaLabel([
      /^stop streaming$/i,
      /^stop sharing$/i,
      /^hentikan streaming$/i,
      /^berhenti berbagi$/i,
    ]);
  }

  function findStartScreenShareButton() {
    return findButtonByAriaLabel([
      /^share your screen$/i,
      /^share screen$/i,
      /^bagikan layar$/i,
      /^bagikan layar anda$/i,
    ]);
  }

  function isButtonToggled(btn) {
    if (!btn) return false;
    const ariaChecked = btn.getAttribute('aria-checked');
    if (ariaChecked === 'true') return true;
    const ariaPressed = btn.getAttribute('aria-pressed');
    if (ariaPressed === 'true') return true;
    const label = (btn.getAttribute('aria-label') || '').toLowerCase();
    return /^(unmute|undeafen|bunyikan|aktifkan suara|batal tulikan)/.test(label);
  }

  function isCameraActive(btn) {
    if (!btn) return false;
    const ariaPressed = btn.getAttribute('aria-pressed');
    if (ariaPressed === 'true') return true;
    const ariaChecked = btn.getAttribute('aria-checked');
    if (ariaChecked === 'true') return true;
    const label = (btn.getAttribute('aria-label') || '').toLowerCase();
    return /(turn off camera|stop video|matikan kamera)/.test(label);
  }

  function getRtcStore() {
    if (rtcStoreRef) return rtcStoreRef;
    if (rtcStoreAttempted) return null;
    rtcStoreAttempted = true;

    try {
      if (!Array.isArray(window.webpackChunkdiscord_app)) return null;
      let wpRequire = null;
      window.webpackChunkdiscord_app.push([
        [Symbol('dmp-rtc')],
        {},
        (req) => {
          wpRequire = req;
        },
      ]);
      window.webpackChunkdiscord_app.pop();
      if (!wpRequire || !wpRequire.c) return null;

      for (const mod of Object.values(wpRequire.c)) {
        const exp = mod && mod.exports;
        if (!exp) continue;
        const candidates = [exp, exp.default, exp.Z, exp.ZP];
        for (const c of candidates) {
          if (
            c &&
            typeof c.getLastPing === 'function' &&
            typeof c.getAveragePing === 'function'
          ) {
            rtcStoreRef = c;
            return rtcStoreRef;
          }
        }
      }
    } catch {
      // Fallback to DOM detection below
    }
    return null;
  }

  function readMyPing(disconnectBtn) {
    let ms = null;
    let source = 'none';

    const store = getRtcStore();
    if (store) {
      try {
        const val = store.getLastPing();
        if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
          ms = Math.round(val);
          source = 'rtc';
        } else {
          const avg = store.getAveragePing();
          if (typeof avg === 'number' && Number.isFinite(avg) && avg >= 0) {
            ms = Math.round(avg);
            source = 'rtc';
          }
        }
      } catch {
        // ignore
      }
    }

    if (ms === null && disconnectBtn) {
      const panel =
        disconnectBtn.closest('[class*="wrapper_"], [class*="connection_"], section') ||
        document.body;
      const nodes = panel.querySelectorAll('[aria-label*="ms"], [title*="ms"], [class*="ping"]');
      for (const n of nodes) {
        const txt = `${n.getAttribute('aria-label') || ''} ${n.getAttribute('title') || ''} ${
          n.textContent || ''
        }`;
        const m = /(\d{1,4})\s*ms/i.exec(txt);
        if (m) {
          ms = Number(m[1]);
          source = 'dom';
          break;
        }
      }
    }

    let level = 'unknown';
    if (ms !== null) {
      if (ms < 80) level = 'good';
      else if (ms <= 180) level = 'warn';
      else level = 'bad';
    } else if (disconnectBtn) {
      level = 'good';
    }

    return { ms, level, source };
  }

  function isOwnVideoElement(video) {
    if (!video) return false;
    const cls = typeof video.className === 'string' ? video.className : '';
    if (/mirror/i.test(cls)) return true;

    try {
      const transform = window.getComputedStyle(video).transform || '';
      if (transform.startsWith('matrix(-1,') || transform.includes('scaleX(-1)')) {
        return true;
      }
    } catch {
      // ignore
    }

    const tile = video.closest('[class*="tile_"], [class*="videoFrame_"], [role="button"]');
    if (tile) {
      const tileCls = typeof tile.className === 'string' ? tile.className : '';
      if (/mirror|self/i.test(tileCls)) return true;
      const aria = (tile.getAttribute('aria-label') || '').toLowerCase();
      if (/\(you\)|your camera|kamera anda|preview/.test(aria)) return true;
    }
    return false;
  }

  function getVideoLabel(video, fallbackIndex, isOwn) {
    if (isOwn) return 'You (Camera)';
    const tile = video.closest('[class*="tile_"], [class*="videoFrame_"], [class*="root_"]');
    if (tile) {
      const overlay = tile.querySelector(
        '[class*="overlayTitleText_"], [class*="overlayTitle_"], [class*="name_"]'
      );
      if (overlay && overlay.textContent) {
        const text = overlay.textContent.trim();
        if (text) return text.length > 22 ? `${text.slice(0, 21)}…` : text;
      }
    }
    return `Stream ${fallbackIndex + 1}`;
  }

  function canReadVideoTrack(video) {
    if (video.srcObject instanceof MediaStream) {
      const tracks = video.srcObject.getVideoTracks();
      if (tracks.some((t) => t.readyState === 'live')) return true;
    }
    return (
      typeof video.captureStream === 'function' || typeof video.mozCaptureStream === 'function'
    );
  }

  function getActiveVideos(hideOwnVideo) {
    const videos = Array.from(document.querySelectorAll('video'));
    const all = [];

    for (const v of videos) {
      if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) continue;
      if (!canReadVideoTrack(v)) continue;
      const isOwn = isOwnVideoElement(v);
      all.push({
        el: v,
        isOwn,
        area: v.videoWidth * v.videoHeight,
        width: v.videoWidth,
        height: v.videoHeight,
      });
    }

    // Prefer remote & largest videos first (screen share / remote camera)
    all.sort((a, b) => {
      if (a.isOwn !== b.isOwn) return a.isOwn ? 1 : -1;
      return b.area - a.area;
    });

    const filtered = hideOwnVideo ? all.filter((item) => !item.isOwn) : all;
    return {
      all,
      filtered,
      hasOwnVideo: all.some((item) => item.isOwn),
    };
  }

  function readPeerQuality(activeVideos) {
    const remote = activeVideos.find((v) => !v.isOwn) || activeVideos[0];
    if (remote && typeof remote.el.getVideoPlaybackQuality === 'function') {
      try {
        const q = remote.el.getVideoPlaybackQuality();
        const prev = peerDropHistory.get(remote.el) || { dropped: 0, total: 0 };
        const dDrop = q.droppedVideoFrames - prev.dropped;
        const dTotal = q.totalVideoFrames - prev.total;
        peerDropHistory.set(remote.el, {
          dropped: q.droppedVideoFrames,
          total: q.totalVideoFrames,
        });

        if (dTotal >= 5) {
          const ratio = dDrop / dTotal;
          if (ratio > 0.25) {
            return { level: 'bad', label: `Unstable (${Math.round(ratio * 100)}% drop)` };
          }
          if (ratio > 0.08) {
            return { level: 'warn', label: `Fair (${Math.round(ratio * 100)}% drop)` };
          }
          return { level: 'good', label: 'Good connection' };
        }
      } catch {
        // ignore
      }
    }

    const badBadge = document.querySelector(
      '[aria-label*="Bad Connection" i], [aria-label*="Poor Connection" i], [aria-label*="Koneksi Buruk" i]'
    );
    if (badBadge) return { level: 'bad', label: 'Poor connection' };

    const warnBadge = document.querySelector(
      '[aria-label*="Connection Issues" i], [aria-label*="High Ping" i]'
    );
    if (warnBadge) return { level: 'warn', label: 'Unstable connection' };

    return { level: 'good', label: 'Good connection' };
  }

  function readConnectionInfo(disconnectBtn) {
    let channelName = 'Voice Connected';
    let subtitle = 'Discord Call';

    if (!disconnectBtn) return { channelName, subtitle };

    const panel =
      disconnectBtn.closest('[class*="wrapper_"], [class*="connection_"], section') ||
      document.body;

    const statusLink = panel.querySelector('a[href*="/channels/"]');
    if (statusLink && statusLink.textContent) {
      const raw = statusLink.textContent.trim();
      const parts = raw
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length >= 2) {
        channelName = parts[0];
        subtitle = parts.slice(1).join(' / ');
      } else if (parts.length === 1) {
        channelName = parts[0];
      }
    } else {
      const subtext = panel.querySelector('[class*="subtext_"], [class*="channel_"]');
      if (subtext && subtext.textContent) {
        const text = subtext.textContent.trim();
        if (text) channelName = text;
      }
    }

    if (channelName.length > 34) channelName = `${channelName.slice(0, 33)}…`;
    if (subtitle.length > 34) subtitle = `${subtitle.slice(0, 33)}…`;

    return { channelName, subtitle };
  }

  function closeVideoSender() {
    if (senderPc) {
      try {
        senderPc.close();
      } catch {
        // ignore
      }
    }
    senderPc = null;
    videoSender = null;
    activeVideoKey = null;
    signalingQueue = [];
  }

  function getVideoTrackFromElement(videoEl) {
    // Use Discord's live MediaStreamTrack directly (zero clone stall, 1:1 frames & timing)
    if (videoEl.srcObject instanceof MediaStream) {
      const liveTrack = videoEl.srcObject.getVideoTracks().find((t) => t.readyState === 'live');
      if (liveTrack) {
        return { track: liveTrack, sourceTrackId: liveTrack.id };
      }
    }

    // Fallback to high-framerate captureStream
    const capture =
      typeof videoEl.captureStream === 'function'
        ? videoEl.captureStream(60)
        : videoEl.mozCaptureStream(60);
    const tracks = capture.getVideoTracks();
    if (!tracks || tracks.length === 0) return null;
    return { track: tracks[0], sourceTrackId: tracks[0].id || 'cap' };
  }

  function getVideoKey(videoEl) {
    if (!videoEl.__dmpId) {
      videoEl.__dmpId = Math.random().toString(36).slice(2, 10);
    }
    let trackId = 'cap';
    if (videoEl.srcObject instanceof MediaStream) {
      const t = videoEl.srcObject.getVideoTracks().find((tr) => tr.readyState === 'live');
      if (t) trackId = t.id;
    }
    return `${videoEl.__dmpId}:${trackId}`;
  }

  function applyRemoteBandwidthSdp(sdp) {
    if (!sdp || typeof sdp !== 'string') return sdp;
    if (/^b=AS:/m.test(sdp)) return sdp;
    return sdp.replace(/(m=video [^\r\n]+\r\nc=IN [^\r\n]+\r\n)/, '$1b=AS:15000\r\n');
  }

  async function applyHighQualitySenderParams(sender) {
    if (!sender || typeof sender.getParameters !== 'function') return;
    try {
      const params = sender.getParameters();
      // Prioritize real-time frame pacing so miniplayer never lags behind Discord
      params.degradationPreference = 'maintain-framerate';
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = 10_000_000;
      params.encodings[0].maxFramerate = 60;
      params.encodings[0].scaleResolutionDownBy = 1;
      await sender.setParameters(params);
    } catch {
      // Chromium may ignore unsupported hints silently
    }
  }

  window.__DISCORD_MINIPLAYER_START_VIDEO__ = async function (selectedIndex, hideOwnVideo) {
    const { filtered } = getActiveVideos(Boolean(hideOwnVideo));
    if (filtered.length === 0) {
      closeVideoSender();
      return { active: false, index: 0, count: 0, label: '', isOwn: false };
    }

    const idx = ((selectedIndex % filtered.length) + filtered.length) % filtered.length;
    const target = filtered[idx];
    const key = getVideoKey(target.el);
    const label = getVideoLabel(target.el, idx, target.isOwn);

    if (
      senderPc &&
      videoSender &&
      senderPc.connectionState !== 'failed' &&
      senderPc.connectionState !== 'closed' &&
      senderPc.iceConnectionState !== 'failed' &&
      senderPc.iceConnectionState !== 'disconnected'
    ) {
      if (activeVideoKey !== key) {
        const next = getVideoTrackFromElement(target.el);
        if (next && next.track) {
          await videoSender.replaceTrack(next.track);
          activeVideoKey = key;
          await applyHighQualitySenderParams(videoSender);
        }
      }
      return {
        active: true,
        reused: true,
        index: idx,
        count: filtered.length,
        label,
        isOwn: target.isOwn,
        width: target.width,
        height: target.height,
      };
    }

    closeVideoSender();

    const extracted = getVideoTrackFromElement(target.el);
    if (!extracted || !extracted.track) {
      return { active: false, index: 0, count: 0, label: '', isOwn: false };
    }

    const pc = new RTCPeerConnection({ iceServers: [] });
    senderPc = pc;
    activeVideoKey = key;

    const stream = new MediaStream([extracted.track]);
    videoSender = pc.addTrack(extracted.track, stream);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        signalingQueue.push({
          type: 'ice',
          candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate,
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (senderPc === pc && (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed')) {
        closeVideoSender();
      }
    };

    const offer = await pc.createOffer({
      offerToReceiveAudio: false,
      offerToReceiveVideo: false,
    });
    await pc.setLocalDescription(offer);
    await applyHighQualitySenderParams(videoSender);

    return {
      active: true,
      reused: false,
      sdp: pc.localDescription.sdp,
      sdpType: pc.localDescription.type,
      index: idx,
      count: filtered.length,
      label,
      isOwn: target.isOwn,
      width: target.width,
      height: target.height,
    };
  };

  window.__DISCORD_MINIPLAYER_SET_ANSWER__ = async function (answer) {
    if (!senderPc || !answer) return false;
    const boostedAnswer = {
      type: answer.type,
      sdp: applyRemoteBandwidthSdp(answer.sdp),
    };
    await senderPc.setRemoteDescription(new RTCSessionDescription(boostedAnswer));
    await applyHighQualitySenderParams(videoSender);
    return true;
  };

  window.__DISCORD_MINIPLAYER_ADD_ICE__ = async function (candidate) {
    if (!senderPc || !candidate) return false;
    try {
      await senderPc.addIceCandidate(new RTCIceCandidate(candidate));
      return true;
    } catch {
      return false;
    }
  };

  window.__DISCORD_MINIPLAYER_DRAIN_SIGNALING__ = function () {
    const out = signalingQueue;
    signalingQueue = [];
    return {
      items: out,
      state: senderPc ? senderPc.iceConnectionState : 'closed',
    };
  };

  window.__DISCORD_MINIPLAYER_STOP_VIDEO__ = function () {
    closeVideoSender();
    return true;
  };

  window.__DISCORD_MINIPLAYER_GET_STATE__ = function (opts) {
    const hideOwnVideo = Boolean(opts && opts.hideOwnVideo);
    const disconnectBtn = findDisconnectButton();
    const inCall = Boolean(disconnectBtn);

    if (inCall && !lastInCall) {
      connectedAt = Date.now();
    } else if (!inCall) {
      connectedAt = null;
      closeVideoSender();
    }
    lastInCall = inCall;

    const muteBtn = findMuteButton();
    const deafenBtn = findDeafenButton();
    const cameraBtn = findCameraButton();
    const stopStreamBtn = findStopStreamingButton();
    const startStreamBtn = findStartScreenShareButton();
    const { channelName, subtitle } = readConnectionInfo(disconnectBtn);

    const { all, filtered, hasOwnVideo } = inCall
      ? getActiveVideos(hideOwnVideo)
      : { all: [], filtered: [], hasOwnVideo: false };

    const myPing = inCall
      ? readMyPing(disconnectBtn)
      : { ms: null, level: 'unknown', source: 'none' };
    const peerQuality = inCall ? readPeerQuality(all) : { level: 'unknown', label: '' };
    const videoSignature = filtered.map((item) => getVideoKey(item.el)).join('|');

    return {
      inCall,
      channelName,
      subtitle,
      muted: isButtonToggled(muteBtn),
      deafened: isButtonToggled(deafenBtn),
      cameraOn: isCameraActive(cameraBtn),
      hasCameraButton: Boolean(cameraBtn),
      screenSharing: Boolean(stopStreamBtn),
      hasScreenShareButton: Boolean(stopStreamBtn || startStreamBtn),
      totalVideoCount: all.length,
      visibleVideoCount: filtered.length,
      videoSignature,
      hasOwnVideo,
      myPingMs: myPing.ms,
      myPingLevel: myPing.level,
      peerQualityLevel: peerQuality.level,
      peerQualityLabel: peerQuality.label,
      connectedAt,
    };
  };

  window.__DISCORD_MINIPLAYER_ACTION__ = function (action) {
    if (action === 'toggle-mute') {
      const btn = findMuteButton();
      if (btn) btn.click();
      return { ok: Boolean(btn) };
    }
    if (action === 'toggle-deafen') {
      const btn = findDeafenButton();
      if (btn) btn.click();
      return { ok: Boolean(btn) };
    }
    if (action === 'toggle-camera') {
      const btn = findCameraButton();
      if (btn) btn.click();
      return { ok: Boolean(btn) };
    }
    if (action === 'toggle-screenshare') {
      const stopBtn = findStopStreamingButton();
      if (stopBtn) {
        stopBtn.click();
        return { ok: true, startedPicker: false };
      }
      const startBtn = findStartScreenShareButton();
      if (startBtn) {
        startBtn.click();
        return { ok: true, startedPicker: true };
      }
      return { ok: false, startedPicker: false };
    }
    if (action === 'disconnect') {
      closeVideoSender();
      const btn = findDisconnectButton();
      if (btn) btn.click();
      return { ok: Boolean(btn) };
    }
    return { ok: false };
  };
})();
