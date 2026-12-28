(function () {
  const BRIDGE_TOKEN = typeof __DMP_TOKEN__ === 'string' ? __DMP_TOKEN__ : '';
  const REPLACE_EXISTING = typeof __DMP_REPLACE__ === 'boolean' ? __DMP_REPLACE__ : false;
  const BRIDGE_VERSION = 5;

  // Clean up legacy v3 global functions if present
  const LEGACY_GLOBALS = [
    '__DISCORD_MINIPLAYER_START_VIDEO__',
    '__DISCORD_MINIPLAYER_SET_ANSWER__',
    '__DISCORD_MINIPLAYER_ADD_ICE__',
    '__DISCORD_MINIPLAYER_DRAIN_SIGNALING__',
    '__DISCORD_MINIPLAYER_STOP_VIDEO__',
    '__DISCORD_MINIPLAYER_GET_STATE__',
    '__DISCORD_MINIPLAYER_ACTION__',
  ];
  if (typeof window.__DISCORD_MINIPLAYER_STOP_VIDEO__ === 'function') {
    try {
      window.__DISCORD_MINIPLAYER_STOP_VIDEO__();
    } catch {
      // ignore
    }
  }
  for (const name of LEGACY_GLOBALS) {
    if (name in window) {
      try {
        delete window[name];
      } catch {
        // ignore
      }
    }
  }

  if (window.__DISCORD_MINIPLAYER_BRIDGE_VERSION__ === BRIDGE_VERSION && !REPLACE_EXISTING) {
    return;
  }
  window.__DISCORD_MINIPLAYER_BRIDGE_VERSION__ = BRIDGE_VERSION;

  // Centralized declarative selector & locale registry (EN / ID)
  const SELECTORS = Object.freeze({
    buttons: 'button[aria-label], [role="button"][aria-label]',
    voicePanel: '[class*="wrapper_"], [class*="connection_"], section',
    channelLink: 'a[href*="/channels/"]',
    channelSubtext: '[class*="subtext_"], [class*="channel_"]',
    headerTitle:
      'main h1, [class*="title_"] h1, [class*="title_"] [class*="defaultColor_"], h1[class*="title_"]',
    videoTile: '[class*="tile_"], [class*="videoFrame_"], [class*="root_"]',
    videoLabel: '[class*="overlayTitleText_"], [class*="overlayTitle_"], [class*="name_"]',
    ignoredVideoContainers:
      '[role="dialog"], [class*="modal_"], [class*="picker_"], [class*="streamPreview_"], [class*="goLiveModal_"]',
    pingNodes: '[aria-label*="ms" i], [title*="ms" i], [class*="ping" i]',
    clickablePing: '[class*="clickablePing"]',
    actionPatterns: {
      disconnect: [
        /^disconnect$/i,
        /^leave call$/i,
        /^putuskan sambungan$/i,
        /^keluar dari panggilan$/i,
      ],
      mute: [/^mute$/i, /^unmute$/i, /^bisukan$/i, /^bunyikan$/i, /^aktifkan suara$/i],
      deafen: [/^deafen$/i, /^undeafen$/i, /^tulikan$/i, /^batal tulikan$/i],
      camera: [
        /^turn on camera$/i,
        /^turn off camera$/i,
        /^start video$/i,
        /^stop video$/i,
        /^aktifkan kamera$/i,
        /^matikan kamera$/i,
        /^nyalakan kamera$/i,
      ],
      stopStream: [
        /^stop streaming$/i,
        /^stop sharing$/i,
        /^hentikan streaming$/i,
        /^berhenti berbagi$/i,
      ],
      startStream: [
        /^share your screen$/i,
        /^share screen$/i,
        /^bagikan layar$/i,
        /^bagikan layar anda$/i,
      ],
    },
    toggledLabelRe: /^(unmute|undeafen|bunyikan|aktifkan suara|batal tulikan)/i,
    cameraActiveLabelRe: /(turn off camera|stop video|matikan kamera)/i,
    ownTileAriaRe: /\(you\)|your camera|kamera anda/i,
    ownScreenAriaRe: /your screen|your stream|layar anda|streaming anda|stream preview/i,
    localCaptureLabelRe:
      /^(?:screen|window|web-contents-media-stream):|^entire screen$|^screen\s+\d+$/i,
    selfStreamHintRe: /\blive\b|\bscreen\b|\bstream\b|\blayar\b/i,
    genericNameRe:
      /^(?:voice connected|terhubung ke suara|direct messages?|pesan langsung|discord call|stream\s+\d+|video|not in call)$/i,
  });

  let connectedAt = null;
  let lastInCall = false;
  let rtcStoreRef = null;
  let userStoreRef = null;
  let streamingStoreRef = null;
  let selectedChannelStoreRef = null;
  let channelStoreRef = null;
  let lastWebpackLookupAt = 0;
  const WEBPACK_LOOKUP_RETRY_MS = 10000;

  // Cached button references (avoids redundant full-DOM querySelectorAll per poll tick)
  const buttonCache = {
    disconnect: null,
    mute: null,
    deafen: null,
    camera: null,
    stopStream: null,
    startStream: null,
  };
  let cachedClickablePingEl = null;
  let lastOptionalScanAt = 0;
  const OPTIONAL_SCAN_TTL_MS = 1800;

  // WeakMap cache keyed by HTMLVideoElement (zero memory leak when elements detach)
  const ownVideoCache = new WeakMap();

  // Session-numbered local WebRTC multi-stream sender state (eliminates replaceTrack glitch)
  const MAX_STREAMS = 6;
  const ICE_GATHER_WAIT_MS = 25;
  const ACTIVE_TIER_SPEC = Object.freeze({
    maxBitrate: 12_000_000,
    maxFramerate: 60,
    scaleResolutionDownBy: 1,
    scalabilityMode: 'L1T1',
    priority: 'high',
    networkPriority: 'high',
  });
  const STANDBY_TIER_SPEC = Object.freeze({
    maxBitrate: 800_000,
    maxFramerate: 15,
    scaleResolutionDownBy: 2,
    scalabilityMode: 'L1T1',
    priority: 'low',
    networkPriority: 'low',
  });
  let senderPc = null;
  let videoSenders = [];
  let activeStreams = [];
  let activeSignature = '';
  let activeTierIndex = -1;
  let preferredVideoKey = null;
  let currentSessionId = 0;
  let signalingQueue = [];
  let trackedCleanups = [];
  let clonedTracks = [];

  function matchesAny(text, patterns) {
    for (let i = 0; i < patterns.length; i += 1) {
      if (patterns[i].test(text)) return true;
    }
    return false;
  }

  function isGenericName(text) {
    if (!text || typeof text !== 'string') return true;
    const trimmed = text.trim();
    if (!trimmed) return true;
    return SELECTORS.genericNameRe.test(trimmed);
  }

  function isCacheEntryValid(el, patterns) {
    if (!el || !el.isConnected) return false;
    const label = (el.getAttribute('aria-label') || '').trim();
    return label.length > 0 && matchesAny(label, patterns);
  }

  function refreshButtonCache({ fullScan = true, forceScan = false } = {}) {
    const missingKeys = [];
    const keys = fullScan ? Object.keys(SELECTORS.actionPatterns) : ['disconnect'];

    let anyCoreMissing = false;
    for (const key of keys) {
      const hadEl = Boolean(buttonCache[key]);
      if (!isCacheEntryValid(buttonCache[key], SELECTORS.actionPatterns[key])) {
        buttonCache[key] = null;
        missingKeys.push(key);
        if (key === 'disconnect' || key === 'mute' || key === 'deafen' || hadEl) {
          anyCoreMissing = true;
        }
      }
    }

    if (missingKeys.length === 0) return buttonCache;

    const now = Date.now();
    if (!forceScan && !anyCoreMissing && now - lastOptionalScanAt < OPTIONAL_SCAN_TTL_MS) {
      return buttonCache;
    }
    if (fullScan) lastOptionalScanAt = now;

    const buttons = document.querySelectorAll(SELECTORS.buttons);
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      const label = (btn.getAttribute('aria-label') || '').trim();
      if (!label) continue;

      for (let j = missingKeys.length - 1; j >= 0; j -= 1) {
        const key = missingKeys[j];
        if (matchesAny(label, SELECTORS.actionPatterns[key])) {
          buttonCache[key] = btn;
          missingKeys.splice(j, 1);
        }
      }
      if (missingKeys.length === 0) break;
    }

    return buttonCache;
  }

  function getCachedButtons(fullScan = true, forceScan = false) {
    return refreshButtonCache({ fullScan, forceScan });
  }

  function isButtonToggled(btn) {
    if (!btn) return false;
    const ariaChecked = btn.getAttribute('aria-checked');
    if (ariaChecked === 'true') return true;
    const ariaPressed = btn.getAttribute('aria-pressed');
    if (ariaPressed === 'true') return true;
    const label = (btn.getAttribute('aria-label') || '').toLowerCase();
    return SELECTORS.toggledLabelRe.test(label);
  }

  function isCameraActive(btn) {
    if (!btn) return false;
    const ariaPressed = btn.getAttribute('aria-pressed');
    if (ariaPressed === 'true') return true;
    const ariaChecked = btn.getAttribute('aria-checked');
    if (ariaChecked === 'true') return true;
    const label = (btn.getAttribute('aria-label') || '').toLowerCase();
    return SELECTORS.cameraActiveLabelRe.test(label);
  }

  function safeExtractCandidates(exp) {
    const out = [exp];
    if (typeof exp !== 'object' && typeof exp !== 'function') return out;
    let keys = [];
    try {
      keys = Object.getOwnPropertyNames(exp);
    } catch {
      return out;
    }
    for (let i = 0; i < keys.length && i < 32; i += 1) {
      const k = keys[i];
      if (k === 'length' || k === 'name' || k === 'prototype' || k === 'arguments' || k === 'caller') {
        continue;
      }
      try {
        const val = exp[k];
        if (val && (typeof val === 'object' || typeof val === 'function')) {
          out.push(val);
        }
      } catch {
        // skip throwing getters
      }
    }
    return out;
  }

  function isRealStoreCandidate(c) {
    if (!c || (typeof c !== 'object' && typeof c !== 'function')) return false;
    try {
      // Reject Discord's i18n Proxy ($$loader / $$baseObject) and any catch-all Proxy
      if ('$$loader' in c || '$$baseObject' in c) return false;
      if (typeof c.__dmp_nonexistent_probe__ !== 'undefined') return false;
      if (typeof c.getName === 'function') {
        const name = c.getName();
        if (typeof name !== 'string' || name.length === 0) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  function matchAndAssignStore(c) {
    if (!isRealStoreCandidate(c)) return;
    let storeName = '';
    try {
      if (typeof c.getName === 'function') {
        const n = c.getName();
        if (typeof n === 'string') storeName = n;
      }
    } catch {
      // ignore
    }

    if (
      !rtcStoreRef &&
      (storeName === 'RTCConnectionStore' ||
        (typeof c.getLastPing === 'function' &&
          (typeof c.getAveragePing === 'function' || typeof c.getPings === 'function')))
    ) {
      rtcStoreRef = c;
    }
    if (
      !userStoreRef &&
      (storeName === 'UserStore' ||
        (typeof c.getCurrentUser === 'function' &&
          (typeof c.getUser === 'function' || typeof c.getUsers === 'function')))
    ) {
      userStoreRef = c;
    }
    if (
      !streamingStoreRef &&
      (storeName === 'ApplicationStreamingStore' ||
        (typeof c.getCurrentUserActiveStream === 'function' &&
          (typeof c.getActiveStreamForUser === 'function' ||
            typeof c.getAllActiveStreams === 'function')))
    ) {
      streamingStoreRef = c;
    }
    if (
      !selectedChannelStoreRef &&
      (storeName === 'SelectedChannelStore' ||
        (typeof c.getVoiceChannelId === 'function' && typeof c.getChannelId === 'function'))
    ) {
      selectedChannelStoreRef = c;
    }
    if (
      !channelStoreRef &&
      (storeName === 'ChannelStore' ||
        (typeof c.getChannel === 'function' &&
          (typeof c.getDMFromUserId === 'function' ||
            typeof c.getMutablePrivateChannels === 'function')))
    ) {
      channelStoreRef = c;
    }
  }

  function ensureWebpackStores() {
    if (
      rtcStoreRef &&
      userStoreRef &&
      streamingStoreRef &&
      selectedChannelStoreRef &&
      channelStoreRef
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastWebpackLookupAt < WEBPACK_LOOKUP_RETRY_MS) return;
    lastWebpackLookupAt = now;

    try {
      const chunkQueue = window.webpackChunkdiscord_app;
      if (!chunkQueue || typeof chunkQueue.push !== 'function') return;
      let wpRequire = null;
      chunkQueue.push([
        [Symbol('dmp-stores')],
        {},
        (req) => {
          wpRequire = req;
        },
      ]);
      if (typeof chunkQueue.pop === 'function') chunkQueue.pop();
      if (!wpRequire || !wpRequire.c) return;

      const modules = Object.values(wpRequire.c);
      for (let i = 0; i < modules.length; i += 1) {
        const exp = modules[i] && modules[i].exports;
        if (!exp) continue;
        const candidates = safeExtractCandidates(exp);
        for (let j = 0; j < candidates.length; j += 1) {
          matchAndAssignStore(candidates[j]);
        }
        if (
          rtcStoreRef &&
          userStoreRef &&
          streamingStoreRef &&
          selectedChannelStoreRef &&
          channelStoreRef
        ) {
          break;
        }
      }
    } catch {
      // Fallback to DOM detection below
    }
  }

  function getDisplayNameFromUser(user) {
    if (!user || typeof user !== 'object') return '';
    for (const candidate of [user.globalName, user.global_name, user.displayName, user.username]) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    }
    return '';
  }

  function getCurrentUserIdentity() {
    ensureWebpackStores();
    const names = new Set();
    let id = null;

    if (userStoreRef) {
      try {
        const me = userStoreRef.getCurrentUser();
        if (me && typeof me === 'object') {
          if (me.id) id = String(me.id);
          for (const raw of [me.globalName, me.global_name, me.displayName, me.username]) {
            if (typeof raw === 'string' && raw.trim().length > 0) {
              names.add(raw.trim().toLowerCase());
            }
          }
        }
      } catch {
        // ignore
      }
    }

    let isSharingScreen = Boolean(buttonCache.stopStream && buttonCache.stopStream.isConnected);
    if (!isSharingScreen && streamingStoreRef) {
      try {
        isSharingScreen = Boolean(streamingStoreRef.getCurrentUserActiveStream());
      } catch {
        // ignore
      }
    }

    return { id, names, isSharingScreen };
  }

  function extractPingNumber(store) {
    if (!store) return null;
    try {
      const last = store.getLastPing();
      if (typeof last === 'number' && Number.isFinite(last) && last > 0) {
        return Math.round(last);
      }
    } catch {
      // ignore
    }
    try {
      if (typeof store.getAveragePing === 'function') {
        const avg = store.getAveragePing();
        if (typeof avg === 'number' && Number.isFinite(avg) && avg > 0) {
          return Math.round(avg);
        }
      }
    } catch {
      // ignore
    }
    try {
      if (typeof store.getPings === 'function') {
        const pings = store.getPings();
        if (Array.isArray(pings) && pings.length > 0) {
          const tail = pings[pings.length - 1];
          const val =
            typeof tail === 'number' ? tail : tail && (tail.value ?? tail.ping);
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            return Math.round(val);
          }
        }
      }
    } catch {
      // ignore
    }
    try {
      if (typeof store.getRTCConnection === 'function') {
        const conn = store.getRTCConnection();
        if (conn) {
          const val =
            typeof conn.getPing === 'function'
              ? conn.getPing()
              : conn.lastPing ?? conn.ping;
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            return Math.round(val);
          }
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  function readPingFromDiscordFiber(disconnectBtn) {
    let el = cachedClickablePingEl;
    if (!el || !el.isConnected) {
      el = null;
      if (disconnectBtn && typeof disconnectBtn.closest === 'function') {
        const panel = disconnectBtn.closest(SELECTORS.voicePanel);
        if (panel && typeof panel.querySelector === 'function') {
          el = panel.querySelector(SELECTORS.clickablePing);
        }
      }
      if (!el && typeof document.querySelector === 'function') {
        el = document.querySelector(SELECTORS.clickablePing);
      }
      cachedClickablePingEl = el;
    }
    if (!el) return null;

    const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
    if (!fiberKey) return null;

    let fiber = el[fiberKey];
    let qualityHint = null;
    for (let depth = 0; fiber && depth < 10; depth += 1) {
      const props = fiber.memoizedProps;
      if (props && typeof props === 'object') {
        if (!qualityHint && typeof props.quality === 'string') {
          qualityHint = props.quality.toLowerCase();
        }
        for (const propKey of ['text', 'aria-label', 'title']) {
          const val = props[propKey];
          if (typeof val === 'string') {
            const match = /(\d{1,4})\s*ms/i.exec(val);
            if (match) {
              return { ms: Number(match[1]), qualityHint };
            }
          }
        }
      }
      fiber = fiber.return;
    }

    if (qualityHint) {
      return { ms: null, qualityHint };
    }
    return null;
  }

  function readMyPing(disconnectBtn) {
    ensureWebpackStores();
    let ms = extractPingNumber(rtcStoreRef);
    let qualityHint = null;

    // Primary live source on modern Discord Rspack builds: exact tooltip text prop on clickablePing fiber
    if (ms === null) {
      const fiberPing = readPingFromDiscordFiber(disconnectBtn);
      if (fiberPing) {
        if (fiberPing.ms !== null) ms = fiberPing.ms;
        if (fiberPing.qualityHint) qualityHint = fiberPing.qualityHint;
      }
    }

    // Fallback: inspect DOM attributes around voice connection panel
    if (ms === null && disconnectBtn) {
      let scope = disconnectBtn.closest(SELECTORS.voicePanel);
      for (let depth = 0; depth < 5 && scope && ms === null; depth += 1) {
        const nodes = scope.querySelectorAll(SELECTORS.pingNodes);
        for (let i = 0; i < nodes.length; i += 1) {
          const n = nodes[i];
          const txt = `${n.getAttribute('aria-label') || ''} ${n.getAttribute('title') || ''} ${
            n.textContent || ''
          }`;
          const m = /(\d{1,4})\s*ms/i.exec(txt);
          if (m) {
            ms = Number(m[1]);
            break;
          }
        }
        scope = scope.parentElement;
      }
    }

    let level = 'unknown';
    if (ms !== null) {
      if (ms < 80) level = 'good';
      else if (ms <= 180) level = 'warn';
      else level = 'bad';
    } else if (qualityHint === 'bad') {
      level = 'bad';
    } else if (qualityHint === 'average') {
      level = 'warn';
    } else if (qualityHint === 'fine' || disconnectBtn) {
      level = 'good';
    }

    return { ms, level };
  }

  function getPrimaryLiveVideoTrack(video) {
    if (
      video &&
      video.srcObject &&
      (video.srcObject instanceof MediaStream || typeof video.srcObject.getVideoTracks === 'function')
    ) {
      const tracks = video.srcObject.getVideoTracks();
      for (let i = 0; i < tracks.length; i += 1) {
        if (tracks[i] && tracks[i].readyState === 'live') return tracks[i];
      }
    }
    return null;
  }

  function isLocalScreenCaptureTrack(track) {
    if (!track) return false;
    const label = typeof track.label === 'string' ? track.label.trim() : '';
    if (label && SELECTORS.localCaptureLabelRe.test(label)) {
      return true;
    }
    if (typeof track.getSettings === 'function') {
      try {
        const settings = track.getSettings();
        if (
          settings &&
          typeof settings.displaySurface === 'string' &&
          settings.displaySurface.length > 0
        ) {
          return true;
        }
      } catch {
        // ignore
      }
    }
    return false;
  }

  function getRawTileLabel(tile) {
    if (!tile) return '';
    const overlay =
      typeof tile.querySelector === 'function' ? tile.querySelector(SELECTORS.videoLabel) : null;
    if (overlay && overlay.textContent) {
      const text = overlay.textContent.trim();
      if (text && !isGenericName(text)) return text;
    }
    const aria =
      (typeof tile.getAttribute === 'function' ? tile.getAttribute('aria-label') : '') || '';
    const cleaned = aria.replace(/\s*\(.*?\)\s*/g, '').trim();
    return cleaned && !isGenericName(cleaned) ? cleaned : '';
  }

  function tileMatchesLocalName(rawLabel, identity) {
    if (!rawLabel || !identity || identity.names.size === 0) return false;
    const normalized = rawLabel.trim().toLowerCase();
    if (identity.names.has(normalized)) return true;
    for (const name of identity.names) {
      if (
        name.length >= 2 &&
        normalized.startsWith(name) &&
        /[\s(\-·'’]/.test(normalized[name.length] || '')
      ) {
        return true;
      }
    }
    return false;
  }

  function tileHasStopStreamButton(tile) {
    if (!tile || typeof tile.querySelectorAll !== 'function') return false;
    const buttons = tile.querySelectorAll(SELECTORS.buttons);
    for (let i = 0; i < buttons.length; i += 1) {
      const lbl = (buttons[i].getAttribute('aria-label') || '').trim();
      if (lbl && matchesAny(lbl, SELECTORS.actionPatterns.stopStream)) return true;
    }
    return false;
  }

  function classifyVideoElement(video, identity) {
    if (!video) {
      return { ignore: true, isOwn: false, isOwnScreen: false, isOwnCamera: false };
    }

    const liveTrack = getPrimaryLiveVideoTrack(video);
    const trackKey = liveTrack ? `${liveTrack.id || ''}:${liveTrack.label || ''}` : 'no-track';
    const cls = typeof video.className === 'string' ? video.className : '';
    const sharingFlag = identity && identity.isSharingScreen ? '1' : '0';
    const cacheKey = `${cls}|${trackKey}|${sharingFlag}`;
    const now = Date.now();
    const cached = ownVideoCache.get(video);
    if (cached && cached.cacheKey === cacheKey && now - cached.ts < 1200) {
      return cached.result;
    }

    let result = { ignore: false, isOwn: false, isOwnScreen: false, isOwnCamera: false };

    if (typeof video.closest === 'function' && video.closest(SELECTORS.ignoredVideoContainers)) {
      result = { ignore: true, isOwn: false, isOwnScreen: false, isOwnCamera: false };
      ownVideoCache.set(video, { cacheKey, result, ts: now });
      return result;
    }

    if (isLocalScreenCaptureTrack(liveTrack)) {
      result = { ignore: false, isOwn: true, isOwnScreen: true, isOwnCamera: false };
      ownVideoCache.set(video, { cacheKey, result, ts: now });
      return result;
    }

    const tile =
      typeof video.closest === 'function'
        ? video.closest('[class*="tile_"], [class*="videoFrame_"], [role="button"]')
        : null;
    const tileCls = tile && typeof tile.className === 'string' ? tile.className : '';
    const tileAria =
      tile && typeof tile.getAttribute === 'function'
        ? (tile.getAttribute('aria-label') || '').toLowerCase()
        : '';

    if (
      SELECTORS.ownScreenAriaRe.test(tileAria) ||
      /selfstream|self-stream/i.test(tileCls) ||
      tileHasStopStreamButton(tile)
    ) {
      result = { ignore: false, isOwn: true, isOwnScreen: true, isOwnCamera: false };
      ownVideoCache.set(video, { cacheKey, result, ts: now });
      return result;
    }

    let isMirrored = /mirror/i.test(cls);
    if (!isMirrored) {
      try {
        const transform = window.getComputedStyle(video).transform || '';
        if (transform.startsWith('matrix(-1,') || transform.includes('scaleX(-1)')) {
          isMirrored = true;
        }
      } catch {
        // ignore
      }
    }

    if (
      isMirrored ||
      /mirror|selfvideo|selfcam/i.test(tileCls) ||
      SELECTORS.ownTileAriaRe.test(tileAria)
    ) {
      result = { ignore: false, isOwn: true, isOwnScreen: false, isOwnCamera: true };
      ownVideoCache.set(video, { cacheKey, result, ts: now });
      return result;
    }

    const rawTileLabel = getRawTileLabel(tile);
    if (tileMatchesLocalName(rawTileLabel, identity)) {
      const looksLikeScreen =
        identity.isSharingScreen ||
        SELECTORS.selfStreamHintRe.test(tileAria) ||
        SELECTORS.selfStreamHintRe.test(tileCls);
      result = looksLikeScreen
        ? { ignore: false, isOwn: true, isOwnScreen: true, isOwnCamera: false }
        : { ignore: false, isOwn: true, isOwnScreen: false, isOwnCamera: true };
      ownVideoCache.set(video, { cacheKey, result, ts: now });
      return result;
    }

    ownVideoCache.set(video, { cacheKey, result, ts: now });
    return result;
  }

  function getVideoLabel(video) {
    const tile =
      typeof video.closest === 'function' ? video.closest(SELECTORS.videoTile) : null;
    const raw = getRawTileLabel(tile);
    if (!raw) return '';
    return raw.length > 26 ? `${raw.slice(0, 25)}…` : raw;
  }

  function canReadVideoTrack(video) {
    if (getPrimaryLiveVideoTrack(video)) return true;
    return (
      typeof video.captureStream === 'function' || typeof video.mozCaptureStream === 'function'
    );
  }

  function isElementMirrored(video) {
    let flipped = false;
    let node = video;
    for (let depth = 0; node && depth < 3; depth += 1) {
      let nodeFlipped = false;
      try {
        const transform = window.getComputedStyle(node).transform || '';
        if (transform.startsWith('matrix(-1,') || transform.includes('scaleX(-1)')) {
          nodeFlipped = true;
        }
      } catch {
        // ignore
      }
      if (nodeFlipped) flipped = !flipped;
      node = node.parentElement || null;
    }
    return flipped;
  }

  // Always show ONLY remote peer videos (exclude own camera & own screen share)
  function getActivePeerVideos(identity = getCurrentUserIdentity()) {
    const videos = document.querySelectorAll('video');
    const peers = [];

    for (let i = 0; i < videos.length; i += 1) {
      const v = videos[i];
      if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) continue;
      if (!canReadVideoTrack(v)) continue;
      const cls = classifyVideoElement(v, identity);
      if (cls.ignore || cls.isOwn) continue;

      peers.push({
        el: v,
        area: v.videoWidth * v.videoHeight,
        width: v.videoWidth,
        height: v.videoHeight,
        label: getVideoLabel(v),
        mirrored: isElementMirrored(v),
      });
    }

    // Prefer largest remote stream first (peer screen share > peer camera)
    peers.sort((a, b) => b.area - a.area);
    return peers;
  }

  function resolveCallDisplayName(disconnectBtn, identity, peerVideos) {
    ensureWebpackStores();
    let name = '';

    // Priority 1: Exact active voice/DM channel from Discord webpack stores
    if (selectedChannelStoreRef && channelStoreRef) {
      try {
        const voiceChannelId = selectedChannelStoreRef.getVoiceChannelId();
        if (voiceChannelId) {
          const ch = channelStoreRef.getChannel(voiceChannelId);
          if (ch) {
            // Type 1 = 1-on-1 DM
            if (ch.type === 1) {
              if (Array.isArray(ch.recipients) && userStoreRef && typeof userStoreRef.getUser === 'function') {
                const peerId = ch.recipients.find((rid) => String(rid) !== String(identity.id));
                if (peerId) {
                  name = getDisplayNameFromUser(userStoreRef.getUser(peerId));
                }
              }
              if (!name && Array.isArray(ch.rawRecipients)) {
                const peerObj = ch.rawRecipients.find((u) => u && String(u.id) !== String(identity.id));
                name = getDisplayNameFromUser(peerObj);
              }
            } else if (ch.type === 3) {
              // Type 3 = Group DM
              if (typeof ch.name === 'string' && ch.name.trim()) {
                name = ch.name.trim();
              } else if (Array.isArray(ch.recipients) && userStoreRef && typeof userStoreRef.getUser === 'function') {
                const peerNames = ch.recipients
                  .filter((rid) => String(rid) !== String(identity.id))
                  .slice(0, 3)
                  .map((rid) => getDisplayNameFromUser(userStoreRef.getUser(rid)))
                  .filter(Boolean);
                if (peerNames.length > 0) name = peerNames.join(', ');
              }
            } else if (typeof ch.name === 'string' && ch.name.trim()) {
              name = ch.name.trim();
            }
          }
        }
      } catch {
        // Fallback to DOM below
      }
    }

    // Priority 2: DOM fallback (strictly rejects "Direct Messages", "Voice Connected", etc.)
    if (isGenericName(name) && disconnectBtn) {
      name = '';
      const panel = disconnectBtn.closest(SELECTORS.voicePanel) || document.body;
      const statusLink = panel.querySelector(SELECTORS.channelLink);
      if (statusLink && statusLink.textContent) {
        const parts = statusLink.textContent
          .trim()
          .split('/')
          .map((s) => s.trim())
          .filter((s) => !isGenericName(s));
        if (parts.length > 0) name = parts[0];
      }
      if (!name) {
        const subtext = panel.querySelector(SELECTORS.channelSubtext);
        if (subtext && subtext.textContent) {
          const text = subtext.textContent.trim();
          if (!isGenericName(text)) name = text;
        }
      }
    }

    if (!name) {
      const headerTitle = document.querySelector(SELECTORS.headerTitle);
      if (headerTitle && headerTitle.textContent) {
        const title = headerTitle.textContent.trim();
        if (!isGenericName(title) && title.length <= 40) {
          name = title;
        }
      }
    }

    // Priority 3: Active remote peer video label
    if (!name && Array.isArray(peerVideos) && peerVideos.length > 0) {
      const firstNamed = peerVideos.find((p) => p.label && !isGenericName(p.label));
      if (firstNamed) name = firstNamed.label;
    }

    if (!name) return '';
    return name.length > 26 ? `${name.slice(0, 25)}…` : name;
  }

  function detachTrackEndedListeners() {
    for (let i = 0; i < trackedCleanups.length; i += 1) {
      try {
        trackedCleanups[i]();
      } catch {
        // ignore
      }
    }
    trackedCleanups = [];
  }

  function watchTrackEnded(track) {
    if (!track || typeof track.addEventListener !== 'function') return;
    const onEnded = () => {
      activeSignature = '';
    };
    track.addEventListener('ended', onEnded, { once: true });
    trackedCleanups.push(() => {
      try {
        track.removeEventListener('ended', onEnded);
      } catch {
        // ignore
      }
    });
  }

  function closeVideoSender() {
    detachTrackEndedListeners();
    for (let i = 0; i < clonedTracks.length; i += 1) {
      try {
        clonedTracks[i].stop();
      } catch {
        // ignore
      }
    }
    clonedTracks = [];
    if (senderPc) {
      try {
        senderPc.close();
      } catch {
        // ignore
      }
    }
    senderPc = null;
    videoSenders = [];
    activeStreams = [];
    activeSignature = '';
    activeTierIndex = -1;
    signalingQueue = [];
  }

  function applyMotionHint(track) {
    if (track && 'contentHint' in track) {
      try {
        track.contentHint = 'motion';
      } catch {
        // ignore
      }
    }
  }

  function getVideoTrackFromElement(videoEl) {
    const liveTrack = getPrimaryLiveVideoTrack(videoEl);
    if (liveTrack) {
      let track = liveTrack;
      let owned = false;
      if (typeof liveTrack.clone === 'function') {
        try {
          track = liveTrack.clone();
          owned = true;
        } catch {
          track = liveTrack;
        }
      }
      applyMotionHint(track);
      return { track, sourceTrack: liveTrack, owned };
    }

    const capture =
      typeof videoEl.captureStream === 'function'
        ? videoEl.captureStream(60)
        : videoEl.mozCaptureStream(60);
    const tracks = capture.getVideoTracks();
    if (!tracks || tracks.length === 0) return null;
    applyMotionHint(tracks[0]);
    return { track: tracks[0], sourceTrack: null, owned: true };
  }

  function getVideoKey(videoEl) {
    if (!videoEl.__dmpId) {
      videoEl.__dmpId = Math.random().toString(36).slice(2, 10);
    }
    const t = getPrimaryLiveVideoTrack(videoEl);
    const trackId = t ? t.id : 'cap';
    return `${videoEl.__dmpId}:${trackId}`;
  }

  function getCodecLatencyRank(codec) {
    const mime = String((codec && codec.mimeType) || '').toLowerCase();
    const fmtp = String((codec && codec.sdpFmtpLine) || '').toLowerCase();
    if (mime === 'video/vp8') return 0;
    if (mime === 'video/h264' && (fmtp.includes('42e0') || fmtp.includes('4200'))) return 1;
    if (mime === 'video/rtx' || mime === 'video/red' || mime === 'video/ulpfec' || mime === 'video/flexfec-03') {
      return 2;
    }
    return 3;
  }

  function applyLowLatencyCodecPrefs(pc) {
    if (
      !pc ||
      typeof pc.getTransceivers !== 'function' ||
      typeof RTCRtpSender === 'undefined' ||
      typeof RTCRtpSender.getCapabilities !== 'function'
    ) {
      return;
    }
    try {
      const caps = RTCRtpSender.getCapabilities('video');
      if (!caps || !Array.isArray(caps.codecs) || caps.codecs.length === 0) return;
      const ordered = caps.codecs
        .map((codec, idx) => ({ codec, idx, rank: getCodecLatencyRank(codec) }))
        .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
        .map((entry) => entry.codec);

      for (const transceiver of pc.getTransceivers()) {
        if (transceiver && typeof transceiver.setCodecPreferences === 'function') {
          try {
            transceiver.setCodecPreferences(ordered);
          } catch {
            // ignore unsupported codec preference per transceiver
          }
        }
      }
    } catch {
      // ignore
    }
  }

  async function applySenderTierParams(sender, isActive) {
    if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
      return;
    }
    const spec = isActive ? ACTIVE_TIER_SPEC : STANDBY_TIER_SPEC;
    try {
      const params = sender.getParameters();
      params.degradationPreference = 'maintain-framerate';
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = spec.maxBitrate;
      params.encodings[0].maxFramerate = spec.maxFramerate;
      params.encodings[0].scaleResolutionDownBy = spec.scaleResolutionDownBy;
      params.encodings[0].scalabilityMode = spec.scalabilityMode;
      params.encodings[0].priority = spec.priority;
      params.encodings[0].networkPriority = spec.networkPriority;
      await sender.setParameters(params);
      return;
    } catch {
      // Retry without optional WebRTC extensions (scalabilityMode / priority)
    }
    try {
      const fallbackParams = sender.getParameters();
      fallbackParams.degradationPreference = 'maintain-framerate';
      if (!fallbackParams.encodings || fallbackParams.encodings.length === 0) {
        fallbackParams.encodings = [{}];
      }
      fallbackParams.encodings[0].maxBitrate = spec.maxBitrate;
      fallbackParams.encodings[0].maxFramerate = spec.maxFramerate;
      fallbackParams.encodings[0].scaleResolutionDownBy = spec.scaleResolutionDownBy;
      await sender.setParameters(fallbackParams);
    } catch {
      // ignore
    }
  }

  async function applyAllSenderTiers(senders, activeIdx) {
    if (!Array.isArray(senders) || senders.length === 0) return;
    await Promise.all(senders.map((sender, i) => applySenderTierParams(sender, i === activeIdx)));
  }

  function waitForLocalIceGathering(pc, timeoutMs = ICE_GATHER_WAIT_MS) {
    if (
      !pc ||
      pc.iceGatheringState === 'complete' ||
      typeof pc.iceGatheringState !== 'string' ||
      typeof setTimeout !== 'function'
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

  async function startVideo(payload) {
    const selectedIndex = Number(payload && payload.selectedIndex) || 0;
    const userSwitched = Boolean(payload && payload.userSwitched);
    const allPeers = getActivePeerVideos();
    const peers = allPeers.slice(0, MAX_STREAMS);

    if (peers.length === 0) {
      preferredVideoKey = null;
      closeVideoSender();
      return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
    }

    const keys = peers.map((item) => getVideoKey(item.el));
    const signature = keys.join('|');

    let idx = ((selectedIndex % peers.length) + peers.length) % peers.length;
    if (!userSwitched && preferredVideoKey) {
      const pinnedIdx = keys.indexOf(preferredVideoKey);
      if (pinnedIdx >= 0) {
        idx = pinnedIdx;
      }
    }
    preferredVideoKey = keys[idx];

    if (
      senderPc &&
      videoSenders.length === peers.length &&
      activeSignature === signature &&
      senderPc.connectionState !== 'failed' &&
      senderPc.connectionState !== 'closed' &&
      senderPc.iceConnectionState !== 'failed' &&
      senderPc.iceConnectionState !== 'disconnected'
    ) {
      if (idx !== activeTierIndex) {
        activeTierIndex = idx;
        await applyAllSenderTiers(videoSenders, idx);
      }
      // Refresh live labels & mirror orientation per slot without touching tracks
      activeStreams = activeStreams.map((entry, i) => ({
        key: keys[i],
        streamId: entry.streamId,
        label: peers[i].label || '',
        mirrored: Boolean(peers[i].mirrored),
      }));
      const cur = activeStreams[idx] || { label: '', mirrored: false };
      return {
        active: true,
        reused: true,
        sessionId: currentSessionId,
        index: idx,
        count: activeStreams.length,
        label: cur.label,
        mirrored: cur.mirrored,
        streams: activeStreams,
        width: peers[idx].width,
        height: peers[idx].height,
      };
    }

    closeVideoSender();

    const prepared = [];
    for (let i = 0; i < peers.length; i += 1) {
      const extracted = getVideoTrackFromElement(peers[i].el);
      if (!extracted || !extracted.track) continue;
      if (extracted.owned) clonedTracks.push(extracted.track);
      prepared.push({
        peer: peers[i],
        key: keys[i],
        track: extracted.track,
        sourceTrack: extracted.sourceTrack,
      });
    }

    if (prepared.length === 0) {
      return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
    }

    currentSessionId += 1;
    const pcSessionId = currentSessionId;
    const pc = new RTCPeerConnection({ iceServers: [] });
    senderPc = pc;
    activeSignature = prepared.map((p) => p.key).join('|');
    const safeIdx = Math.min(idx, prepared.length - 1);
    activeTierIndex = safeIdx;

    const senders = [];
    const streamsMeta = [];
    for (let i = 0; i < prepared.length; i += 1) {
      const item = prepared[i];
      watchTrackEnded(item.track);
      if (item.sourceTrack && item.sourceTrack !== item.track) {
        watchTrackEnded(item.sourceTrack);
      }
      const outStream = new MediaStream([item.track]);
      const sender = pc.addTrack(item.track, outStream);
      senders.push(sender);
      streamsMeta.push({
        key: item.key,
        streamId: outStream.id || `stream-${i}`,
        label: item.peer.label || '',
        mirrored: Boolean(item.peer.mirrored),
      });
    }
    videoSenders = senders;
    activeStreams = streamsMeta;
    applyLowLatencyCodecPrefs(pc);

    pc.onicecandidate = (e) => {
      if (e.candidate && currentSessionId === pcSessionId) {
        signalingQueue.push({
          type: 'ice',
          sessionId: pcSessionId,
          candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate,
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (
        senderPc === pc &&
        (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed')
      ) {
        closeVideoSender();
      }
    };

    const offer = await pc.createOffer({
      offerToReceiveAudio: false,
      offerToReceiveVideo: false,
    });
    if (senderPc !== pc || currentSessionId !== pcSessionId) {
      return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
    }
    await pc.setLocalDescription(offer);
    if (senderPc !== pc || currentSessionId !== pcSessionId) {
      return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
    }
    await applyAllSenderTiers(videoSenders, safeIdx);
    await waitForLocalIceGathering(pc, ICE_GATHER_WAIT_MS);
    if (senderPc !== pc || currentSessionId !== pcSessionId) {
      return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
    }

    const activeMeta = streamsMeta[safeIdx];
    return {
      active: true,
      reused: false,
      sessionId: pcSessionId,
      sdp: pc.localDescription.sdp,
      sdpType: pc.localDescription.type,
      index: safeIdx,
      count: streamsMeta.length,
      label: activeMeta.label,
      mirrored: activeMeta.mirrored,
      streams: streamsMeta,
      width: prepared[safeIdx].peer.width,
      height: prepared[safeIdx].peer.height,
    };
  }

  async function setAnswer(answer) {
    if (!senderPc || !answer) return false;
    if (answer.sessionId !== undefined && answer.sessionId !== currentSessionId) {
      return false;
    }
    await senderPc.setRemoteDescription(
      new RTCSessionDescription({ type: answer.type, sdp: answer.sdp })
    );
    const tierIdx = activeTierIndex >= 0 ? activeTierIndex : 0;
    await applyAllSenderTiers(videoSenders, tierIdx);
    return true;
  }

  async function getVideoStats() {
    if (!senderPc || typeof senderPc.getStats !== 'function') {
      return { active: false };
    }
    try {
      const stats = await senderPc.getStats();
      const outbound = [];
      stats.forEach((report) => {
        if (report.type === 'outbound-rtp' && report.kind === 'video') {
          const encoded = Number(report.framesEncoded) || 0;
          const totalEncMs = (Number(report.totalEncodeTime) || 0) * 1000;
          outbound.push({
            framesEncoded: encoded,
            avgEncodeMs: encoded > 0 ? Number((totalEncMs / encoded).toFixed(2)) : null,
            fps: report.framesPerSecond ?? null,
            targetBitrate: report.targetBitrate ?? null,
            qualityLimitationReason: report.qualityLimitationReason || 'none',
          });
        }
      });
      return {
        active: true,
        activeTierIndex,
        streamCount: videoSenders.length,
        outbound,
      };
    } catch {
      return { active: false };
    }
  }

  async function addIce(payload) {
    if (!senderPc || !payload) return false;
    if (
      payload.sessionId !== null &&
      payload.sessionId !== undefined &&
      payload.sessionId !== currentSessionId
    ) {
      return false;
    }
    const candidate =
      payload.candidate && typeof payload.candidate === 'object' ? payload.candidate : payload;
    try {
      await senderPc.addIceCandidate(new RTCIceCandidate(candidate));
      return true;
    } catch {
      return false;
    }
  }

  function drainSignaling() {
    const out = signalingQueue;
    signalingQueue = [];
    return {
      sessionId: currentSessionId,
      items: out,
      state: senderPc ? senderPc.iceConnectionState : 'closed',
    };
  }

  function getState() {
    const disconnectOnly = getCachedButtons(false);
    const inCall = Boolean(disconnectOnly.disconnect);

    if (inCall && !lastInCall) {
      connectedAt = Date.now();
    } else if (!inCall) {
      connectedAt = null;
      cachedClickablePingEl = null;
      preferredVideoKey = null;
      closeVideoSender();
    }
    lastInCall = inCall;

    if (!inCall) {
      return {
        inCall: false,
        channelName: '',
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
    }

    const btns = getCachedButtons(true);
    const identity = getCurrentUserIdentity();
    const peers = getActivePeerVideos(identity);
    const channelName = resolveCallDisplayName(btns.disconnect, identity, peers);
    const myPing = readMyPing(btns.disconnect);
    const videoSignature = peers.map((item) => getVideoKey(item.el)).join('|');

    return {
      inCall: true,
      channelName,
      muted: isButtonToggled(btns.mute),
      deafened: isButtonToggled(btns.deafen),
      cameraOn: isCameraActive(btns.camera),
      hasCameraButton: Boolean(btns.camera),
      screenSharing: Boolean(btns.stopStream),
      hasScreenShareButton: Boolean(btns.stopStream || btns.startStream),
      visibleVideoCount: peers.length,
      videoSignature,
      myPingMs: myPing.ms,
      myPingLevel: myPing.level,
      connectedAt,
    };
  }

  function handleAction(payload) {
    const action = payload && typeof payload.action === 'string' ? payload.action : payload;
    const btns = getCachedButtons(true, true);
    if (action === 'toggle-mute') {
      if (btns.mute) btns.mute.click();
      return { ok: Boolean(btns.mute) };
    }
    if (action === 'toggle-deafen') {
      if (btns.deafen) btns.deafen.click();
      return { ok: Boolean(btns.deafen) };
    }
    if (action === 'toggle-camera') {
      if (btns.camera) btns.camera.click();
      return { ok: Boolean(btns.camera) };
    }
    if (action === 'toggle-screenshare') {
      if (btns.stopStream) {
        btns.stopStream.click();
        return { ok: true, startedPicker: false };
      }
      if (btns.startStream) {
        btns.startStream.click();
        return { ok: true, startedPicker: true };
      }
      return { ok: false, startedPicker: false };
    }
    if (action === 'disconnect') {
      preferredVideoKey = null;
      closeVideoSender();
      if (btns.disconnect) btns.disconnect.click();
      return { ok: Boolean(btns.disconnect) };
    }
    return { ok: false };
  }

  function teardown() {
    preferredVideoKey = null;
    closeVideoSender();
    try {
      delete window.__DISCORD_MINIPLAYER_DISPATCH__;
      delete window.__DISCORD_MINIPLAYER_BRIDGE_VERSION__;
    } catch {
      // ignore
    }
    return true;
  }

  function dispatch(token, method, payload) {
    if (BRIDGE_TOKEN && token !== BRIDGE_TOKEN) return null;
    switch (method) {
      case 'getState':
        return getState();
      case 'action':
        return handleAction(payload);
      case 'startVideo':
        return startVideo(payload);
      case 'setAnswer':
        return setAnswer(payload);
      case 'addIce':
        return addIce(payload);
      case 'drainSignaling':
        return drainSignaling();
      case 'getVideoStats':
        return getVideoStats();
      case 'stopVideo':
        closeVideoSender();
        return true;
      case 'teardown':
        return teardown();
      default:
        return null;
    }
  }

  Object.defineProperty(window, '__DISCORD_MINIPLAYER_DISPATCH__', {
    value: dispatch,
    configurable: true,
    enumerable: false,
    writable: false,
  });
})();
