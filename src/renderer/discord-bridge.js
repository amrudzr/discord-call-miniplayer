(function () {
  const BRIDGE_TOKEN = typeof __DMP_TOKEN__ === 'string' ? __DMP_TOKEN__ : '';
  const REPLACE_EXISTING = typeof __DMP_REPLACE__ === 'boolean' ? __DMP_REPLACE__ : false;
  const BRIDGE_VERSION = 6;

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
    voicePanelScope:
      '[class*="panels_"], [class*="connection_"], [class*="rtcConnectionStatus_"], section[aria-label]',
    channelLink: 'a[href*="/channels/"]',
    channelSubtext: '[class*="subtext_"], [class*="channel_"]',
    headerTitle:
      'main h1, [class*="title_"] h1, [class*="title_"] [class*="defaultColor_"], h1[class*="title_"]',
    videoTile: '[class*="tile_"], [class*="videoFrame_"], [class*="root_"]',
    videoLabel:
      '[class*="overlayTitleText_"], [class*="overlayTitle_"], [class*="participantName_"], [class*="name_"]',
    ignoredVideoContainers:
      '[role="dialog"], [class*="modal_"], [class*="picker_"], [class*="streamPreview_"], [class*="goLiveModal_"]',
    pingNodes: '[aria-label*="ms" i], [title*="ms" i], [class*="ping" i]',
    clickablePing: '[class*="clickablePing"]',
    incomingCallContainer: '[class*="incomingCall"], [class*="incomingCallInner"]',
    activeCallContainer: '[class*="callContainer"], [class*="voiceCall"], [class*="callWrapper"], main',
    ongoingDmSidebarLink:
      'a[href*="/channels/@me/"][aria-label*="Ongoing Call" i], a[href*="/channels/@me/"][aria-label*="Ringing" i], a[href*="/channels/@me/"][aria-label*="Panggilan" i]',
    chatMessageIgnore:
      '[id^="chat-messages"], [class*="messageContent"], [class*="markup_"], [class*="scrollerInner_"], [class*="chatContent_"] [class*="messagesWrapper_"]',
    incomingCallerText:
      '[class*="title_"], [class*="name_"], [class*="callerName_"], [class*="header_"], h1, h2, h3, [class*="text-lg"], [class*="defaultColor_"]',
    incomingActionPatterns: {
      accept: [
        /^(?:join|join call|join voice|join voice call|accept|answer|gabung|gabung panggilan|gabung ke panggilan|gabung suara|gabung ke suara|terima|jawab)(?:\b|$)/i,
      ],
      activeJoin: [
        /^(?:join|join call|join voice|join voice call|gabung|gabung panggilan|gabung ke panggilan|gabung suara|gabung ke suara)(?:\b|$)/i,
      ],
      acceptVideo: [
        /^(?:join with video|join video|join call with video|accept with video|turn on camera|gabung dengan video|gabung video|terima dengan video|aktifkan kamera|nyalakan kamera)(?:\b|$)/i,
      ],
      decline: [/^(?:decline|dismiss|tolak|abaikan|ignore)(?:\b|$)/i],
    },
    incomingGenericRe:
      /^(?:incoming call|panggilan masuk|is calling you|sedang menelepon|calling\.{0,3}|memanggil\.{0,3}|join|join call|join voice|join voice call|join with video|decline|dismiss|gabung|gabung panggilan|gabung suara|tolak|abaikan|in a call|ongoing call|play activities here|options)$/i,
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

  let bridgeDisposed = false;
  let connectedAt = null;
  let lastInCall = false;
  let lastIncomingCall = false;
  let cachedIncomingMatch = null;
  let joinFastScanUntil = 0;
  let activeNavWatcherCleanup = null;
  let activeCamWatcherCleanup = null;
  let rtcStoreRef = null;
  let userStoreRef = null;
  let streamingStoreRef = null;
  let selectedChannelStoreRef = null;
  let channelStoreRef = null;
  let mediaEngineStoreRef = null;
  let relationshipStoreRef = null;
  let guildMemberStoreRef = null;
  let lastWebpackLookupAt = 0;
  const WEBPACK_LOOKUP_RETRY_MS = 10000;

  // Flux store change tracking (zero DOM work inside Discord's synchronous dispatch)
  let storeEpoch = 0;
  let nicknameEpoch = 0;
  let hasVoiceStoreListener = false;
  let voiceStoreConfirmedWorking = false;
  let idleDomVerifiedEmpty = false;
  let verifiedIdleStoreEpoch = -1;
  let lastIdleDomScanAt = 0;
  const subscribedStores = new Set();
  const storeListenerCleanups = [];

  // Delta state tracking (avoids redundant IPC cloning & JSON.stringify)
  let stateSeq = 0;
  let lastEmittedState = null;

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
  let lastCoreIdleScanAt = 0;
  const OPTIONAL_SCAN_TTL_MS = 3500;
  const IDLE_DOM_SCAN_TTL_MS = 2500;

  // WeakMap cache keyed by HTMLVideoElement (zero memory leak when elements detach)
  // Caches classification, CSS mirror orientation, and tile label to eliminate forced reflows
  const videoMetaCache = new WeakMap();
  const VIDEO_META_CACHE_TTL_MS = 10000;

  // Session-numbered local WebRTC multi-stream sender state (eliminates replaceTrack glitch)
  const MAX_STREAMS = 6;
  const ICE_GATHER_WAIT_MS = 25;
  let senderPc = null;
  let videoSenders = [];
  let activeStreams = [];
  let activePeerMeta = [];
  let activeTarget = { targetWidth: 0, targetHeight: 0, cssWidth: 0 };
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

  function scanButtonsIntoCache(buttonList, missingKeys) {
    if (!buttonList || missingKeys.length === 0) return;
    for (let i = 0; i < buttonList.length; i += 1) {
      const btn = buttonList[i];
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
  }

  function scanVoicePanelsForMissing(missingKeys) {
    if (missingKeys.length === 0) return;
    const panels = [];
    if (buttonCache.disconnect && typeof buttonCache.disconnect.closest === 'function') {
      const ownPanel = buttonCache.disconnect.closest(SELECTORS.voicePanel);
      if (ownPanel) panels.push(ownPanel);
    }
    const scoped = document.querySelectorAll(SELECTORS.voicePanelScope);
    for (let i = 0; i < scoped.length; i += 1) {
      if (panels.indexOf(scoped[i]) === -1) panels.push(scoped[i]);
    }
    for (let i = 0; i < panels.length && missingKeys.length > 0; i += 1) {
      if (typeof panels[i].querySelectorAll === 'function') {
        scanButtonsIntoCache(panels[i].querySelectorAll(SELECTORS.buttons), missingKeys);
      }
    }
  }

  function isOwnScreenSharingFromStore() {
    if (!streamingStoreRef) return null;
    try {
      return Boolean(streamingStoreRef.getCurrentUserActiveStream());
    } catch {
      return null;
    }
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

    // Avoid scanning the whole DOM every tick solely for the mutually-exclusive stream button
    const storeSharing = isOwnScreenSharingFromStore();
    if (!forceScan && fullScan) {
      const hasStop = Boolean(buttonCache.stopStream);
      const hasStart = Boolean(buttonCache.startStream);
      if (hasStop && !hasStart && storeSharing !== false) {
        const idx = missingKeys.indexOf('startStream');
        if (idx >= 0) missingKeys.splice(idx, 1);
      } else if (hasStart && !hasStop && storeSharing !== true) {
        const idx = missingKeys.indexOf('stopStream');
        if (idx >= 0) missingKeys.splice(idx, 1);
      }
      if (missingKeys.length === 0) return buttonCache;
    }

    const now = Date.now();
    const isIdleDisconnectLookup = !fullScan && !buttonCache.disconnect;
    if (!forceScan) {
      if (isIdleDisconnectLookup) {
        if (lastCoreIdleScanAt > 0 && now - lastCoreIdleScanAt < IDLE_DOM_SCAN_TTL_MS) {
          return buttonCache;
        }
        lastCoreIdleScanAt = now;
      } else if (!anyCoreMissing && now - lastOptionalScanAt < OPTIONAL_SCAN_TTL_MS) {
        return buttonCache;
      }
    }
    if (fullScan) lastOptionalScanAt = now;

    // Scoped voice-panel lookup first (visits ~5 buttons instead of hundreds)
    scanVoicePanelsForMissing(missingKeys);
    if (missingKeys.length === 0) return buttonCache;

    if (
      !forceScan &&
      fullScan &&
      !anyCoreMissing &&
      missingKeys.every((k) => k === 'stopStream' || k === 'startStream' || k === 'camera')
    ) {
      return buttonCache;
    }

    scanButtonsIntoCache(document.querySelectorAll(SELECTORS.buttons), missingKeys);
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

  function onStoreChange() {
    storeEpoch += 1;
  }

  function onNicknameStoreChange() {
    storeEpoch += 1;
    nicknameEpoch += 1;
  }

  function subscribeStoreListener(store, listener = onStoreChange) {
    if (!store || subscribedStores.has(store)) return false;
    if (
      typeof store.addChangeListener !== 'function' ||
      typeof store.removeChangeListener !== 'function'
    ) {
      return false;
    }
    try {
      store.addChangeListener(listener);
      subscribedStores.add(store);
      storeListenerCleanups.push(() => {
        try {
          store.removeChangeListener(listener);
        } catch {
          // ignore
        }
      });
      return true;
    } catch {
      return false;
    }
  }

  function detachStoreListeners() {
    for (let i = 0; i < storeListenerCleanups.length; i += 1) {
      storeListenerCleanups[i]();
    }
    storeListenerCleanups.length = 0;
    subscribedStores.clear();
    hasVoiceStoreListener = false;
  }

  function allStoresResolved() {
    return Boolean(
      rtcStoreRef &&
        userStoreRef &&
        streamingStoreRef &&
        selectedChannelStoreRef &&
        channelStoreRef &&
        mediaEngineStoreRef &&
        relationshipStoreRef &&
        guildMemberStoreRef
    );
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
      subscribeStoreListener(c);
    }
    if (
      !selectedChannelStoreRef &&
      (storeName === 'SelectedChannelStore' ||
        (typeof c.getVoiceChannelId === 'function' && typeof c.getChannelId === 'function'))
    ) {
      selectedChannelStoreRef = c;
      if (subscribeStoreListener(c)) {
        hasVoiceStoreListener = true;
      }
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
    if (
      !mediaEngineStoreRef &&
      (storeName === 'MediaEngineStore' ||
        (typeof c.isSelfMute === 'function' && typeof c.isSelfDeaf === 'function'))
    ) {
      mediaEngineStoreRef = c;
      subscribeStoreListener(c);
    }
    if (
      !relationshipStoreRef &&
      (storeName === 'RelationshipStore' ||
        (typeof c.getNickname === 'function' &&
          (typeof c.isFriend === 'function' || typeof c.getFriendIDs === 'function')))
    ) {
      relationshipStoreRef = c;
      subscribeStoreListener(c, onNicknameStoreChange);
    }
    if (
      !guildMemberStoreRef &&
      (storeName === 'GuildMemberStore' ||
        (typeof c.getNick === 'function' &&
          (typeof c.getMember === 'function' || typeof c.getMembers === 'function')))
    ) {
      guildMemberStoreRef = c;
      subscribeStoreListener(c, onNicknameStoreChange);
    }
  }

  function ensureWebpackStores() {
    if (allStoresResolved()) return;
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
        if (allStoresResolved()) break;
      }
    } catch {
      // Fallback to DOM detection below
    }
  }

  function getDisplayNameFromUser(user) {
    if (!user || typeof user !== 'object') return '';
    for (const candidate of [
      user.nick,
      user.nickname,
      user.globalName,
      user.global_name,
      user.displayName,
      user.username,
    ]) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    }
    return '';
  }

  function getActiveVoiceGuildId() {
    if (!selectedChannelStoreRef || !channelStoreRef) return null;
    try {
      const vcId = selectedChannelStoreRef.getVoiceChannelId();
      if (!vcId) return null;
      const ch = channelStoreRef.getChannel(vcId);
      return ch && ch.guild_id ? String(ch.guild_id) : null;
    } catch {
      return null;
    }
  }

  function resolvePreferredPeerName(
    userId,
    fallbackUserObj = null,
    guildId = null,
    directNick = ''
  ) {
    const uid = userId !== undefined && userId !== null ? String(userId) : '';

    // 1. Server nickname (when inside a Guild voice channel)
    if (uid && guildId && guildMemberStoreRef && typeof guildMemberStoreRef.getNick === 'function') {
      try {
        const serverNick = guildMemberStoreRef.getNick(String(guildId), uid);
        if (typeof serverNick === 'string' && serverNick.trim().length > 0) {
          return serverNick.trim();
        }
      } catch {
        // ignore
      }
    }

    // 2. Friend nickname (set personally by current user in DMs/Friends)
    if (uid && relationshipStoreRef && typeof relationshipStoreRef.getNickname === 'function') {
      try {
        const friendNick = relationshipStoreRef.getNickname(uid);
        if (typeof friendNick === 'string' && friendNick.trim().length > 0) {
          return friendNick.trim();
        }
      } catch {
        // ignore
      }
    }

    // 3. Direct React Fiber nick prop (e.g. participant.userNick / member.nick)
    if (typeof directNick === 'string' && directNick.trim().length > 0) {
      return directNick.trim();
    }

    // 4. Global display name or username from UserStore / fallback user object
    if (uid && userStoreRef && typeof userStoreRef.getUser === 'function') {
      try {
        const resolved = getDisplayNameFromUser(userStoreRef.getUser(uid));
        if (resolved) return resolved;
      } catch {
        // ignore
      }
    }
    return getDisplayNameFromUser(fallbackUserObj);
  }

  function getCurrentUserIdentity() {
    ensureWebpackStores();
    const names = new Set();
    let id = null;
    let displayName = '';

    if (userStoreRef) {
      try {
        const me = userStoreRef.getCurrentUser();
        if (me && typeof me === 'object') {
          if (me.id) id = String(me.id);
          displayName = getDisplayNameFromUser(me);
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

    return { id, names, displayName, isSharingScreen };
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

  const SNOWFLAKE_RE = /^\d{16,22}$/;

  function extractSnowflakeFromMaybeStreamId(raw) {
    if (typeof raw !== 'string') return '';
    if (SNOWFLAKE_RE.test(raw)) return raw;
    const parts = raw.split(':');
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      if (SNOWFLAKE_RE.test(parts[i])) return parts[i];
    }
    return '';
  }

  function extractUserFromFiberProps(props) {
    if (!props || typeof props !== 'object') return null;

    let directNick = '';
    for (const nk of ['nick', 'userNick']) {
      if (typeof props[nk] === 'string' && props[nk].trim()) {
        directNick = props[nk].trim();
        break;
      }
    }
    if (!directNick && props.member && typeof props.member.nick === 'string' && props.member.nick.trim()) {
      directNick = props.member.nick.trim();
    }
    if (!directNick && props.participant) {
      for (const pk of ['userNick', 'nick']) {
        if (typeof props.participant[pk] === 'string' && props.participant[pk].trim()) {
          directNick = props.participant[pk].trim();
          break;
        }
      }
    }

    const fiberGuildId =
      (props.guildId && SNOWFLAKE_RE.test(String(props.guildId)) && String(props.guildId)) ||
      (props.channel && props.channel.guild_id && String(props.channel.guild_id)) ||
      (props.participant && props.participant.guildId && String(props.participant.guildId)) ||
      null;

    const candidates = [
      props.user,
      props.participant && props.participant.user,
      props.member && props.member.user,
      props.participant,
      props.member,
    ];
    for (let i = 0; i < candidates.length; i += 1) {
      const obj = candidates[i];
      if (!obj || typeof obj !== 'object') continue;
      const uidRaw = obj.userId ?? obj.id;
      const uid =
        uidRaw !== undefined && uidRaw !== null
          ? SNOWFLAKE_RE.test(String(uidRaw))
            ? String(uidRaw)
            : extractSnowflakeFromMaybeStreamId(String(uidRaw))
          : '';
      if (uid) {
        return {
          userId: uid,
          userObj: obj.username || obj.globalName || obj.global_name || obj.nick ? obj : null,
          directNick,
          guildId: fiberGuildId,
        };
      }
    }
    for (const key of ['userId', 'ownerId']) {
      const val = props[key];
      if (val !== undefined && val !== null && SNOWFLAKE_RE.test(String(val))) {
        return { userId: String(val), userObj: null, directNick, guildId: fiberGuildId };
      }
    }
    for (const streamObj of [props.stream, props.activeStream]) {
      if (streamObj && streamObj.ownerId && SNOWFLAKE_RE.test(String(streamObj.ownerId))) {
        return {
          userId: String(streamObj.ownerId),
          userObj: null,
          directNick,
          guildId:
            fiberGuildId ||
            (streamObj.guildId && SNOWFLAKE_RE.test(String(streamObj.guildId))
              ? String(streamObj.guildId)
              : null),
        };
      }
    }
    return null;
  }

  function readVideoUserFromFiber(video, tile, identity) {
    const startNodes = [];
    if (tile && tile !== video) startNodes.push(tile);
    if (tile && tile.parentElement && tile.parentElement !== tile) startNodes.push(tile.parentElement);
    startNodes.push(video);

    const activeGuildId = getActiveVoiceGuildId();
    for (let n = 0; n < startNodes.length; n += 1) {
      const el = startNodes[n];
      if (!el || typeof el !== 'object') continue;
      const fiberKey = Object.keys(el).find(
        (k) => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')
      );
      if (!fiberKey) continue;
      let fiber = el[fiberKey];
      for (let depth = 0; fiber && depth < 28; depth += 1) {
        const props = fiber.memoizedProps;
        const found = extractUserFromFiberProps(props);
        if (found) {
          const isOwn = Boolean(identity && identity.id && found.userId === String(identity.id));
          const resolvedName = isOwn
            ? identity.displayName || getDisplayNameFromUser(found.userObj) || found.directNick
            : resolvePreferredPeerName(
                found.userId,
                found.userObj,
                found.guildId || activeGuildId,
                found.directNick
              );
          return { isOwn, name: resolvedName };
        }
        fiber = fiber.return;
      }
    }
    return null;
  }

  function findOuterVideoTile(video) {
    if (!video || typeof video.closest !== 'function') return null;
    // Prefer outer [class*="tile_"] / participant container first so inner [class*="videoFrame_"] does not hide sibling labels
    return (
      video.closest('[class*="tile_"], [class*="tileContainer_"], [class*="participant_"]') ||
      video.closest('[class*="root_"], [class*="videoFrame_"], [role="button"]')
    );
  }

  function getRawTileLabel(tile) {
    if (!tile) return '';
    if (typeof tile.querySelectorAll === 'function') {
      const labels = tile.querySelectorAll(SELECTORS.videoLabel);
      for (let i = 0; i < labels.length; i += 1) {
        const text = labels[i] && labels[i].textContent ? labels[i].textContent.trim() : '';
        if (text && !isGenericName(text)) return text;
      }
    }
    if (typeof tile.querySelector === 'function') {
      const overlay = tile.querySelector(SELECTORS.videoLabel);
      if (overlay && overlay.textContent) {
        const text = overlay.textContent.trim();
        if (text && !isGenericName(text)) return text;
      }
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

  function readInlineTransform(node) {
    try {
      return node && node.style && typeof node.style.transform === 'string'
        ? node.style.transform
        : '';
    } catch {
      return '';
    }
  }

  function computeNodeMirroredChain(video) {
    let selfMirrored = false;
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
      if (depth === 0 && nodeFlipped) selfMirrored = true;
      if (nodeFlipped) flipped = !flipped;
      node = node.parentElement || null;
    }
    return { selfMirrored, mirrored: flipped };
  }

  function getCachedVideoMeta(video, identity) {
    if (!video) {
      return {
        ignore: true,
        isOwn: false,
        isOwnScreen: false,
        isOwnCamera: false,
        mirrored: false,
        label: '',
        rawTileLabel: '',
        isScreenHint: false,
      };
    }

    const liveTrack = getPrimaryLiveVideoTrack(video);
    const trackKey = liveTrack ? `${liveTrack.id || ''}:${liveTrack.label || ''}` : 'no-track';
    const cls = typeof video.className === 'string' ? video.className : '';
    const parent = video.parentElement || null;
    const parentCls = parent && typeof parent.className === 'string' ? parent.className : '';
    const inlineTf = `${readInlineTransform(video)}|${readInlineTransform(parent)}`;
    const sharingFlag = identity && identity.isSharingScreen ? '1' : '0';
    const cacheKey = `${cls}|${parentCls}|${inlineTf}|${trackKey}|${sharingFlag}|${nicknameEpoch}`;
    const now = Date.now();
    const cached = videoMetaCache.get(video);
    if (cached && cached.cacheKey === cacheKey && now - cached.ts < VIDEO_META_CACHE_TTL_MS) {
      return cached.meta;
    }

    const meta = {
      ignore: false,
      isOwn: false,
      isOwnScreen: false,
      isOwnCamera: false,
      mirrored: false,
      label: '',
      rawTileLabel: '',
      isScreenHint: false,
    };

    if (typeof video.closest === 'function' && video.closest(SELECTORS.ignoredVideoContainers)) {
      meta.ignore = true;
      videoMetaCache.set(video, { cacheKey, meta, ts: now });
      return meta;
    }

    if (isLocalScreenCaptureTrack(liveTrack)) {
      meta.isOwn = true;
      meta.isOwnScreen = true;
      meta.isScreenHint = true;
      videoMetaCache.set(video, { cacheKey, meta, ts: now });
      return meta;
    }

    const tile = findOuterVideoTile(video);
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
      meta.isOwn = true;
      meta.isOwnScreen = true;
      meta.isScreenHint = true;
      videoMetaCache.set(video, { cacheKey, meta, ts: now });
      return meta;
    }

    // Single unified getComputedStyle pass for both own-camera mirror detection and peer orientation
    const chain = computeNodeMirroredChain(video);
    meta.mirrored = chain.mirrored;
    const isSelfMirrored = /mirror/i.test(cls) || /mirror/i.test(parentCls) || chain.selfMirrored;

    const rawTileLabel = getRawTileLabel(tile);
    const fiberUser = readVideoUserFromFiber(video, tile, identity);
    meta.isScreenHint =
      SELECTORS.selfStreamHintRe.test(tileAria) || SELECTORS.selfStreamHintRe.test(tileCls);
    const fiberName = fiberUser && fiberUser.name ? fiberUser.name : '';
    const bestLabel =
      fiberName && !meta.isScreenHint ? fiberName : rawTileLabel || fiberName;
    meta.rawTileLabel = bestLabel;
    meta.label = bestLabel.length > 26 ? `${bestLabel.slice(0, 25)}…` : bestLabel;

    if (fiberUser) {
      if (fiberUser.isOwn) {
        const looksLikeScreen = identity.isSharingScreen || meta.isScreenHint;
        meta.isOwn = true;
        meta.isOwnScreen = looksLikeScreen;
        meta.isOwnCamera = !looksLikeScreen;
      }
      videoMetaCache.set(video, { cacheKey, meta, ts: now });
      return meta;
    }

    const matchesSelfName = tileMatchesLocalName(bestLabel, identity);
    const hasExplicitPeerName = Boolean(bestLabel) && !matchesSelfName;

    // Never misclassify a tile whose explicit label belongs to another user as own camera.
    if (
      !hasExplicitPeerName &&
      (isSelfMirrored ||
        /mirror|selfvideo|selfcam/i.test(tileCls) ||
        SELECTORS.ownTileAriaRe.test(tileAria))
    ) {
      meta.isOwn = true;
      meta.isOwnCamera = true;
      videoMetaCache.set(video, { cacheKey, meta, ts: now });
      return meta;
    }

    if (matchesSelfName) {
      const looksLikeScreen = identity.isSharingScreen || meta.isScreenHint;
      meta.isOwn = true;
      meta.isOwnScreen = looksLikeScreen;
      meta.isOwnCamera = !looksLikeScreen;
      videoMetaCache.set(video, { cacheKey, meta, ts: now });
      return meta;
    }

    videoMetaCache.set(video, { cacheKey, meta, ts: now });
    return meta;
  }

  function canReadVideoTrack(video) {
    if (getPrimaryLiveVideoTrack(video)) return true;
    return (
      typeof video.captureStream === 'function' || typeof video.mozCaptureStream === 'function'
    );
  }

  // Remote peer videos come first; own camera is switchable with own username; own screen share is always excluded
  function getActivePeerVideos(identity = getCurrentUserIdentity()) {
    const videos = document.querySelectorAll('video');
    const peers = [];

    for (let i = 0; i < videos.length; i += 1) {
      const v = videos[i];
      if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) continue;
      if (!canReadVideoTrack(v)) continue;
      const meta = getCachedVideoMeta(v, identity);
      if (meta.ignore || meta.isOwnScreen) continue;

      const isOwn = Boolean(meta.isOwnCamera);
      const rawOwnLabel = identity && identity.displayName ? identity.displayName : '';
      const label = isOwn
        ? (rawOwnLabel
            ? rawOwnLabel.length > 26
              ? `${rawOwnLabel.slice(0, 25)}…`
              : rawOwnLabel
            : meta.label || 'You')
        : meta.label;

      peers.push({
        el: v,
        area: v.videoWidth * v.videoHeight,
        width: v.videoWidth,
        height: v.videoHeight,
        label,
        isOwn,
        mirrored: meta.mirrored,
        isScreenShare:
          !isOwn && (meta.isScreenHint || (v.videoWidth >= 1600 && v.videoHeight >= 900)),
      });
    }

    // Prefer remote peer streams ahead of own camera; within each group prefer largest area
    peers.sort((a, b) => {
      if (a.isOwn !== b.isOwn) return a.isOwn ? 1 : -1;
      return b.area - a.area;
    });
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
              if (Array.isArray(ch.recipients)) {
                const peerId = ch.recipients.find((rid) => String(rid) !== String(identity.id));
                if (peerId) {
                  name = resolvePreferredPeerName(peerId);
                }
              }
              if (!name && Array.isArray(ch.rawRecipients)) {
                const peerObj = ch.rawRecipients.find((u) => u && String(u.id) !== String(identity.id));
                if (peerObj) {
                  name = resolvePreferredPeerName(peerObj.id, peerObj);
                }
              }
            } else if (ch.type === 3) {
              // Type 3 = Group DM
              if (typeof ch.name === 'string' && ch.name.trim()) {
                name = ch.name.trim();
              } else if (Array.isArray(ch.recipients)) {
                const peerNames = ch.recipients
                  .filter((rid) => String(rid) !== String(identity.id))
                  .slice(0, 3)
                  .map((rid) => resolvePreferredPeerName(rid))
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
      const href =
        statusLink && typeof statusLink.getAttribute === 'function'
          ? statusLink.getAttribute('href') || ''
          : '';
      const isDmHref = href.includes('/channels/@me/');

      // For DM calls, main header h1 shows Friend Nickname / Display Name, whereas statusLink may show raw @username
      if (isDmHref) {
        const dmHeader = document.querySelector(SELECTORS.headerTitle);
        if (dmHeader && dmHeader.textContent) {
          const title = dmHeader.textContent.trim();
          if (!isGenericName(title) && title.length <= 40) {
            name = title;
          }
        }
      }

      if (!name && statusLink && statusLink.textContent) {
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
    activePeerMeta = [];
    activeSignature = '';
    activeTierIndex = -1;
    signalingQueue = [];
  }

  function isSenderConnectionHealthy() {
    return Boolean(
      senderPc &&
        activeSignature &&
        senderPc.connectionState !== 'failed' &&
        senderPc.connectionState !== 'closed' &&
        senderPc.iceConnectionState !== 'failed' &&
        senderPc.iceConnectionState !== 'closed'
    );
  }

  function applyMotionHint(track, fps = 30) {
    if (track && 'contentHint' in track) {
      try {
        track.contentHint = fps >= 60 ? 'detail' : 'motion';
      } catch {
        // ignore
      }
    }
  }

  function getVideoTrackFromElement(videoEl, captureFps = 30) {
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
      applyMotionHint(track, captureFps);
      return { track, sourceTrack: liveTrack, owned };
    }

    const capture =
      typeof videoEl.captureStream === 'function'
        ? videoEl.captureStream(captureFps)
        : videoEl.mozCaptureStream(captureFps);
    const tracks = capture.getVideoTracks();
    if (!tracks || tracks.length === 0) return null;
    applyMotionHint(tracks[0], captureFps);
    return { track: tracks[0], sourceTrack: null, owned: true };
  }

  function normalizeTarget(payload) {
    if (!payload || typeof payload !== 'object') return activeTarget;
    const tw = Number(payload.targetWidth);
    const th = Number(payload.targetHeight);
    const cw = Number(payload.cssWidth);
    return {
      targetWidth: Number.isFinite(tw) && tw > 0 ? Math.round(tw) : activeTarget.targetWidth,
      targetHeight: Number.isFinite(th) && th > 0 ? Math.round(th) : activeTarget.targetHeight,
      cssWidth: Number.isFinite(cw) && cw > 0 ? Math.round(cw) : activeTarget.cssWidth,
    };
  }

  function computeEncoderSpec(peerMeta, target, isActive) {
    if (!isActive) {
      return {
        degradationPreference: 'balanced',
        active: false,
        maxBitrate: 64_000,
        maxFramerate: 1,
        scaleResolutionDownBy: 4,
        scalabilityMode: 'L1T1',
        priority: 'low',
        networkPriority: 'low',
      };
    }

    const isScreen = Boolean(peerMeta && peerMeta.isScreenShare);
    const srcW = Math.max(1, Number(peerMeta && peerMeta.width) || 1280);
    const srcH = Math.max(1, Number(peerMeta && peerMeta.height) || 720);
    const tgtW = Number(target && target.targetWidth) || 0;
    const tgtH = Number(target && target.targetHeight) || 0;
    const hasTarget = tgtW > 0 && tgtH > 0;
    const cssWidth = Number(target && target.cssWidth) || tgtW || 0;
    const enlarged = !hasTarget || cssWidth > 380;
    const maxFramerate = isScreen || enlarged ? 60 : 30;

    let scale = 1;
    if (hasTarget) {
      const floorW = isScreen ? 1280 : 854;
      const floorH = isScreen ? 720 : 480;
      const desiredW = Math.max(tgtW * 1.35, floorW);
      const desiredH = Math.max(tgtH * 1.35, floorH);
      const rawScale = Math.min(srcW / desiredW, srcH / desiredH);
      if (rawScale > 1.05) {
        scale = Math.min(4, Math.round(rawScale * 100) / 100);
      }
    }

    const effPixelsPerSec = (srcW / scale) * (srcH / scale) * maxFramerate;
    let maxBitrate;
    if ((isScreen && scale === 1) || !hasTarget) {
      maxBitrate = 10_000_000;
    } else if (isScreen) {
      maxBitrate = 3_500_000;
    } else if (effPixelsPerSec <= 16_000_000) {
      maxBitrate = 1_800_000;
    } else if (effPixelsPerSec <= 40_000_000) {
      maxBitrate = 3_500_000;
    } else {
      maxBitrate = 6_000_000;
    }

    return {
      degradationPreference: isScreen ? 'maintain-resolution' : 'maintain-framerate',
      active: true,
      maxBitrate,
      maxFramerate,
      scaleResolutionDownBy: scale,
      scalabilityMode: 'L1T1',
      priority: 'high',
      networkPriority: 'high',
    };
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

  async function applySenderTierParams(sender, peerMeta, target, isActive) {
    if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
      return;
    }
    const spec = computeEncoderSpec(peerMeta, target, isActive);
    try {
      const params = sender.getParameters();
      params.degradationPreference = spec.degradationPreference;
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].active = spec.active;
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
      fallbackParams.degradationPreference = spec.degradationPreference;
      if (!fallbackParams.encodings || fallbackParams.encodings.length === 0) {
        fallbackParams.encodings = [{}];
      }
      fallbackParams.encodings[0].active = spec.active;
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
    await Promise.all(
      senders.map((sender, i) =>
        applySenderTierParams(sender, activePeerMeta[i], activeTarget, i === activeIdx)
      )
    );
  }

  async function updateVideoTarget(payload) {
    activeTarget = normalizeTarget(payload);
    if (bridgeDisposed || !isSenderConnectionHealthy() || videoSenders.length === 0) {
      return { ok: false };
    }
    const pc = senderPc;
    const pcSessionId = currentSessionId;
    await applyAllSenderTiers(videoSenders, activeTierIndex >= 0 ? activeTierIndex : 0);
    if (bridgeDisposed || senderPc !== pc || currentSessionId !== pcSessionId) {
      return { ok: false };
    }
    return { ok: true, index: activeTierIndex };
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
    if (bridgeDisposed) {
      return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
    }
    const selectedIndex = Number(payload && payload.selectedIndex) || 0;
    const userSwitched = Boolean(payload && payload.userSwitched);
    activeTarget = normalizeTarget(payload);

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
      isSenderConnectionHealthy() &&
      videoSenders.length === peers.length &&
      activeSignature === signature &&
      senderPc.iceConnectionState !== 'disconnected'
    ) {
      const pc = senderPc;
      const pcSessionId = currentSessionId;
      activePeerMeta = peers.map((p) => ({
        width: p.width,
        height: p.height,
        isScreenShare: Boolean(p.isScreenShare),
      }));
      // Refresh live labels & mirror orientation per slot without touching tracks
      activeStreams = activeStreams.map((entry, i) => ({
        key: keys[i],
        streamId: entry.streamId,
        label: peers[i].label || '',
        isOwn: Boolean(peers[i].isOwn),
        mirrored: Boolean(peers[i].mirrored),
      }));
      activeTierIndex = idx;
      await applyAllSenderTiers(videoSenders, idx);
      if (bridgeDisposed || senderPc !== pc || currentSessionId !== pcSessionId || !activeSignature) {
        return { active: false, index: 0, count: 0, label: '', isOwn: false, mirrored: false, streams: [] };
      }
      const cur = activeStreams[idx] || { label: '', isOwn: false, mirrored: false };
      return {
        active: true,
        reused: true,
        sessionId: pcSessionId,
        index: idx,
        count: activeStreams.length,
        label: cur.label,
        isOwn: Boolean(cur.isOwn),
        mirrored: cur.mirrored,
        streams: activeStreams,
        width: peers[idx].width,
        height: peers[idx].height,
      };
    }

    closeVideoSender();

    const prepared = [];
    for (let i = 0; i < peers.length; i += 1) {
      const peer = peers[i];
      const captureFps =
        peer.isScreenShare || activeTarget.cssWidth === 0 || activeTarget.cssWidth > 380 ? 60 : 30;
      const extracted = getVideoTrackFromElement(peer.el, captureFps);
      if (!extracted || !extracted.track) continue;
      if (extracted.owned) clonedTracks.push(extracted.track);
      prepared.push({
        peer,
        key: keys[i],
        track: extracted.track,
        sourceTrack: extracted.sourceTrack,
      });
    }

    if (prepared.length === 0) {
      closeVideoSender();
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
    const peerMetas = [];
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
        isOwn: Boolean(item.peer.isOwn),
        mirrored: Boolean(item.peer.mirrored),
      });
      peerMetas.push({
        width: item.peer.width,
        height: item.peer.height,
        isScreenShare: Boolean(item.peer.isScreenShare),
      });
    }
    videoSenders = senders;
    activeStreams = streamsMeta;
    activePeerMeta = peerMetas;
    applyLowLatencyCodecPrefs(pc);

    pc.onicecandidate = (e) => {
      if (e.candidate && !bridgeDisposed && currentSessionId === pcSessionId) {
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

    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: false,
        offerToReceiveVideo: false,
      });
      if (bridgeDisposed || senderPc !== pc || currentSessionId !== pcSessionId) {
        return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
      }
      await pc.setLocalDescription(offer);
      if (bridgeDisposed || senderPc !== pc || currentSessionId !== pcSessionId) {
        return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
      }
      await applyAllSenderTiers(videoSenders, safeIdx);
      if (bridgeDisposed || senderPc !== pc || currentSessionId !== pcSessionId) {
        return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
      }
      await waitForLocalIceGathering(pc, ICE_GATHER_WAIT_MS);
      if (bridgeDisposed || senderPc !== pc || currentSessionId !== pcSessionId) {
        return { active: false, index: 0, count: 0, label: '', mirrored: false, streams: [] };
      }
    } catch {
      if (senderPc === pc && currentSessionId === pcSessionId) {
        closeVideoSender();
      }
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
      isOwn: Boolean(activeMeta.isOwn),
      mirrored: activeMeta.mirrored,
      streams: streamsMeta,
      width: prepared[safeIdx].peer.width,
      height: prepared[safeIdx].peer.height,
    };
  }

  async function setAnswer(answer) {
    if (bridgeDisposed || !senderPc || !answer) return false;
    if (answer.sessionId !== undefined && answer.sessionId !== currentSessionId) {
      return false;
    }
    const pc = senderPc;
    const pcSessionId = currentSessionId;
    await pc.setRemoteDescription(
      new RTCSessionDescription({ type: answer.type, sdp: answer.sdp })
    );
    if (bridgeDisposed || senderPc !== pc || currentSessionId !== pcSessionId) {
      return false;
    }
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

  function isSameState(a, b) {
    if (!a || !b) return false;
    return (
      a.inCall === b.inCall &&
      a.incomingCall === b.incomingCall &&
      a.incomingCallerName === b.incomingCallerName &&
      a.hasIncomingVideoButton === b.hasIncomingVideoButton &&
      a.hasIncomingDeclineButton === b.hasIncomingDeclineButton &&
      a.channelName === b.channelName &&
      a.muted === b.muted &&
      a.deafened === b.deafened &&
      a.cameraOn === b.cameraOn &&
      a.hasCameraButton === b.hasCameraButton &&
      a.screenSharing === b.screenSharing &&
      a.hasScreenShareButton === b.hasScreenShareButton &&
      a.visibleVideoCount === b.visibleVideoCount &&
      a.videoSignature === b.videoSignature &&
      a.senderActive === b.senderActive &&
      a.myPingMs === b.myPingMs &&
      a.myPingLevel === b.myPingLevel &&
      a.connectedAt === b.connectedAt
    );
  }

  function finalizeState(nextState, sinceSeq) {
    if (lastEmittedState && isSameState(lastEmittedState, nextState)) {
      if (Number.isInteger(sinceSeq) && sinceSeq === stateSeq) {
        return { unchanged: true, seq: stateSeq };
      }
      return { ...lastEmittedState, seq: stateSeq };
    }
    stateSeq += 1;
    lastEmittedState = nextState;
    return { ...nextState, seq: stateSeq };
  }

  function readVoiceChannelIdFromStore() {
    if (!selectedChannelStoreRef) return undefined;
    try {
      const id = selectedChannelStoreRef.getVoiceChannelId();
      if (id) {
        voiceStoreConfirmedWorking = true;
        idleDomVerifiedEmpty = false;
      }
      return id || null;
    } catch {
      return undefined;
    }
  }

  function readMuteState(btns) {
    if (mediaEngineStoreRef && typeof mediaEngineStoreRef.isSelfMute === 'function') {
      try {
        return Boolean(mediaEngineStoreRef.isSelfMute());
      } catch {
        // fallback to button
      }
    }
    return isButtonToggled(btns.mute);
  }

  function readDeafState(btns) {
    if (mediaEngineStoreRef && typeof mediaEngineStoreRef.isSelfDeaf === 'function') {
      try {
        return Boolean(mediaEngineStoreRef.isSelfDeaf());
      } catch {
        // fallback to button
      }
    }
    return isButtonToggled(btns.deafen);
  }

  function readCameraState(btns) {
    if (mediaEngineStoreRef && typeof mediaEngineStoreRef.isVideoEnabled === 'function') {
      try {
        return Boolean(mediaEngineStoreRef.isVideoEnabled());
      } catch {
        // fallback to button
      }
    }
    return isCameraActive(btns.camera);
  }

  function isInsideChatMessage(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest(SELECTORS.chatMessageIgnore));
  }

  function getIncomingButtonCandidates(btn) {
    if (!btn || typeof btn.getAttribute !== 'function') return [];
    const out = [];
    const aria = (btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (aria) out.push(aria);
    const txt = (btn.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt && txt.length <= 48 && txt !== aria) out.push(txt);
    return out;
  }

  function isButtonDisabled(btn) {
    if (!btn) return true;
    if (btn.disabled === true) return true;
    if (typeof btn.getAttribute === 'function' && btn.getAttribute('aria-disabled') === 'true') {
      return true;
    }
    return false;
  }

  function findIncomingCallInContainer(
    container,
    { requireDecline = true, useAcceptPatterns = requireDecline } = {}
  ) {
    if (!container || typeof container.querySelectorAll !== 'function') return null;
    let buttons = container.querySelectorAll('button, [role="button"]');
    if (!buttons || buttons.length === 0) {
      buttons = container.querySelectorAll(SELECTORS.buttons);
    }
    if (!buttons || buttons.length === 0) return null;
    const acceptPatterns = useAcceptPatterns
      ? SELECTORS.incomingActionPatterns.accept
      : SELECTORS.incomingActionPatterns.activeJoin;
    let acceptBtn = null;
    let acceptVideoBtn = null;
    let declineBtn = null;
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      if (isInsideChatMessage(btn) || isButtonDisabled(btn)) continue;
      const candidates = getIncomingButtonCandidates(btn);
      for (let j = 0; j < candidates.length; j += 1) {
        const lbl = candidates[j];
        if (!acceptVideoBtn && matchesAny(lbl, SELECTORS.incomingActionPatterns.acceptVideo)) {
          acceptVideoBtn = btn;
          break;
        }
        if (!acceptBtn && matchesAny(lbl, acceptPatterns)) {
          acceptBtn = btn;
          break;
        }
        if (!declineBtn && matchesAny(lbl, SELECTORS.incomingActionPatterns.decline)) {
          declineBtn = btn;
          break;
        }
      }
    }
    if (!acceptBtn && !acceptVideoBtn) return null;
    if (requireDecline && !declineBtn) return null;
    return { container, acceptBtn, acceptVideoBtn, declineBtn, dmLinkEl: null };
  }

  function extractCallerNameFromDmLink(linkEl) {
    if (!linkEl) return '';
    const aria =
      typeof linkEl.getAttribute === 'function'
        ? (linkEl.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()
        : '';
    if (aria) {
      const cleaned = aria
        .replace(/\s*\((?:direct message|group message|pesan langsung|pesan grup)[^)]*\).*$/i, '')
        .replace(/\s*,\s*(?:ongoing call|ringing|panggilan[^,]*|pinned|online|idle|do not disturb|offline).*$/i, '')
        .trim();
      if (cleaned && !SELECTORS.incomingGenericRe.test(cleaned) && !isGenericName(cleaned)) {
        return cleaned.length > 28 ? `${cleaned.slice(0, 27)}…` : cleaned;
      }
    }
    const txt = (linkEl.textContent || '')
      .replace(/\b(?:In a call|Ongoing Call|Ringing|Dalam panggilan|Panggilan berlangsung)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (txt && !SELECTORS.incomingGenericRe.test(txt) && !isGenericName(txt)) {
      return txt.length > 28 ? `${txt.slice(0, 27)}…` : txt;
    }
    return '';
  }

  function readIncomingCallerName(container, dmLinkEl = null) {
    if (dmLinkEl) {
      const fromLink = extractCallerNameFromDmLink(dmLinkEl);
      if (fromLink) return fromLink;
    }
    if (!container) return 'Incoming Call';
    const extract = (node) => {
      if (!node || isInsideChatMessage(node)) return '';
      const txt = node.textContent ? node.textContent.replace(/\s+/g, ' ').trim() : '';
      if (!txt || txt.length > 48) return '';
      if (SELECTORS.incomingGenericRe.test(txt) || isGenericName(txt)) return '';
      return txt.length > 28 ? `${txt.slice(0, 27)}…` : txt;
    };
    if (typeof container.querySelectorAll === 'function') {
      const nodes = container.querySelectorAll(SELECTORS.incomingCallerText);
      for (let i = 0; i < nodes.length; i += 1) {
        const name = extract(nodes[i]);
        if (name) return name;
      }
    }
    if (typeof container.querySelector === 'function') {
      const name = extract(container.querySelector(SELECTORS.incomingCallerText));
      if (name) return name;
    }
    const aria =
      typeof container.getAttribute === 'function'
        ? (container.getAttribute('aria-label') || '').trim()
        : '';
    const cleaned = aria
      .replace(/\s*(?:is calling you|incoming call|panggilan masuk|sedang menelepon).*$/i, '')
      .trim();
    if (cleaned && !SELECTORS.incomingGenericRe.test(cleaned) && !isGenericName(cleaned)) {
      return cleaned.length > 28 ? `${cleaned.slice(0, 27)}…` : cleaned;
    }
    const headerEl =
      typeof document.querySelector === 'function'
        ? document.querySelector(SELECTORS.headerTitle)
        : null;
    const headerName = extract(headerEl);
    if (headerName) return headerName;
    return 'Incoming Call';
  }

  function findOngoingSidebarDmCall() {
    if (typeof document.querySelector !== 'function') return null;
    const dmLinkEl = document.querySelector(SELECTORS.ongoingDmSidebarLink);
    if (!dmLinkEl) return null;
    const aria = (dmLinkEl.getAttribute('aria-label') || '').trim();
    const isRinging = /\bringing\b|\bberdering\b|\bmemanggil\b/i.test(aria);
    return {
      container: dmLinkEl,
      acceptBtn: null,
      acceptVideoBtn: null,
      declineBtn: null,
      dmLinkEl,
      isRinging,
    };
  }

  function isIncomingCacheValid(cached) {
    if (!cached) return false;
    if (cached.acceptBtn && cached.acceptBtn.isConnected && !isButtonDisabled(cached.acceptBtn)) {
      return true;
    }
    if (
      cached.acceptVideoBtn &&
      cached.acceptVideoBtn.isConnected &&
      !isButtonDisabled(cached.acceptVideoBtn)
    ) {
      return true;
    }
    if (cached.dmLinkEl && cached.dmLinkEl.isConnected) {
      return true;
    }
    return false;
  }

  function invalidateIdleDomCache({ enableJoinFastScan = false } = {}) {
    idleDomVerifiedEmpty = false;
    lastIdleDomScanAt = 0;
    lastCoreIdleScanAt = 0;
    lastOptionalScanAt = 0;
    lastEmittedState = null;
    if (enableJoinFastScan) {
      joinFastScanUntil = Date.now() + 3500;
    }
  }

  function cancelNavWatcher() {
    if (activeNavWatcherCleanup) {
      const fn = activeNavWatcherCleanup;
      activeNavWatcherCleanup = null;
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  function cancelCamWatcher() {
    if (activeCamWatcherCleanup) {
      const fn = activeCamWatcherCleanup;
      activeCamWatcherCleanup = null;
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  function cancelPendingJoinWatchers() {
    cancelNavWatcher();
    cancelCamWatcher();
  }

  function waitForDomTarget(
    resolver,
    onFound,
    { timeoutMs = 2400, fallbackPollMs = 45, coalesceMs = 16, onCleanup = null } = {}
  ) {
    let settled = false;
    let observer = null;
    let pollTimer = null;
    let coalesceTimer = null;
    let timeoutTimer = null;

    const cleanup = () => {
      if (settled) return;
      settled = true;
      if (typeof onCleanup === 'function') onCleanup(cleanup);
      if (observer) {
        try {
          observer.disconnect();
        } catch {
          // ignore
        }
        observer = null;
      }
      if (pollTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (coalesceTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(coalesceTimer);
        coalesceTimer = null;
      }
      if (timeoutTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
    };

    const tryResolve = () => {
      if (settled || bridgeDisposed) {
        cleanup();
        return true;
      }
      const target = resolver();
      if (target) {
        cleanup();
        onFound(target);
        return true;
      }
      return false;
    };

    // Synchronous zero-delay check first
    if (tryResolve()) return cleanup;
    if (typeof setTimeout !== 'function') return cleanup;

    const scheduleCheck = () => {
      if (settled || coalesceTimer !== null) return;
      coalesceTimer = setTimeout(() => {
        coalesceTimer = null;
        tryResolve();
      }, coalesceMs);
    };

    if (typeof MutationObserver === 'function' && (document.body || document.documentElement)) {
      try {
        observer = new MutationObserver(scheduleCheck);
        observer.observe(document.body || document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['aria-label', 'disabled', 'aria-disabled'],
        });
      } catch {
        observer = null;
      }
    }

    const scheduleFallbackPoll = () => {
      if (settled) return;
      pollTimer = setTimeout(() => {
        pollTimer = null;
        if (!tryResolve()) {
          scheduleFallbackPoll();
        }
      }, fallbackPollMs);
    };
    // Only poll periodically when MutationObserver is unavailable (or as a slow backup)
    if (!observer) {
      scheduleFallbackPoll();
    }

    timeoutTimer = setTimeout(cleanup, timeoutMs);
    return cleanup;
  }

  function findIncomingCallElements({ allowDialogScan = false, preferCache = false } = {}) {
    if (preferCache && isIncomingCacheValid(cachedIncomingMatch)) {
      return cachedIncomingMatch;
    }

    let firstDialog = null;
    let firstCallContainer = null;

    if (typeof document.querySelector === 'function') {
      const direct = document.querySelector(SELECTORS.incomingCallContainer);
      if (direct) {
        const match = findIncomingCallInContainer(direct, {
          requireDecline: false,
          useAcceptPatterns: true,
        });
        if (match) {
          cachedIncomingMatch = match;
          return match;
        }
      }
      firstDialog = document.querySelector('[role="dialog"]');
      if (firstDialog) {
        const match = findIncomingCallInContainer(firstDialog, {
          requireDecline: true,
          useAcceptPatterns: true,
        });
        if (match) {
          cachedIncomingMatch = match;
          return match;
        }
      }
      firstCallContainer = document.querySelector(
        '[class*="callContainer"], [class*="voiceCall"], [class*="callWrapper"]'
      );
      if (firstCallContainer) {
        const match = findIncomingCallInContainer(firstCallContainer, {
          requireDecline: false,
          useAcceptPatterns: false,
        });
        if (match) {
          cachedIncomingMatch = match;
          return match;
        }
      }
    }
    if (allowDialogScan && typeof document.querySelectorAll === 'function') {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs) {
        for (let i = 0; i < dialogs.length; i += 1) {
          if (dialogs[i] === firstDialog) continue;
          const match = findIncomingCallInContainer(dialogs[i], { requireDecline: true });
          if (match) {
            cachedIncomingMatch = match;
            return match;
          }
        }
      }
      // Also detect ongoing non-ringing DM / Group DM call waiting to be joined
      const callContainers = document.querySelectorAll(SELECTORS.activeCallContainer);
      if (callContainers) {
        for (let i = 0; i < callContainers.length; i += 1) {
          if (callContainers[i] === firstCallContainer) continue;
          const match = findIncomingCallInContainer(callContainers[i], { requireDecline: false });
          if (match) {
            cachedIncomingMatch = match;
            return match;
          }
        }
      }
    }
    // Fallback: user is on Friends / another channel while someone is waiting in a DM call
    const sidebarDm = findOngoingSidebarDmCall();
    if (sidebarDm) {
      cachedIncomingMatch = sidebarDm;
      return sidebarDm;
    }
    cachedIncomingMatch = null;
    return null;
  }

  function readIncomingCallState({ allowDialogScan = false } = {}) {
    const found = findIncomingCallElements({ allowDialogScan });
    if (!found) {
      return {
        incomingCall: false,
        incomingCallerName: '',
        hasIncomingVideoButton: false,
        hasIncomingDeclineButton: false,
      };
    }
    return {
      incomingCall: true,
      incomingCallerName: readIncomingCallerName(found.container, found.dmLinkEl),
      hasIncomingVideoButton: Boolean(found.acceptVideoBtn || found.dmLinkEl),
      hasIncomingDeclineButton: Boolean(found.declineBtn),
    };
  }

  function buildIdleState(incoming = null) {
    return {
      inCall: false,
      incomingCall: Boolean(incoming && incoming.incomingCall),
      incomingCallerName: incoming && incoming.incomingCallerName ? incoming.incomingCallerName : '',
      hasIncomingVideoButton: Boolean(incoming && incoming.hasIncomingVideoButton),
      hasIncomingDeclineButton: Boolean(incoming && incoming.hasIncomingDeclineButton),
      channelName: '',
      muted: false,
      deafened: false,
      cameraOn: false,
      hasCameraButton: false,
      screenSharing: false,
      hasScreenShareButton: false,
      visibleVideoCount: 0,
      videoSignature: '',
      senderActive: false,
      myPingMs: null,
      myPingLevel: 'unknown',
      connectedAt: null,
    };
  }

  function getState(payload) {
    const sinceSeq =
      payload && typeof payload === 'object' && Number.isInteger(payload.sinceSeq)
        ? payload.sinceSeq
        : null;

    ensureWebpackStores();
    const storeVoiceChannelId = readVoiceChannelIdFromStore();
    const cachedDisconnectValid = isCacheEntryValid(
      buttonCache.disconnect,
      SELECTORS.actionPatterns.disconnect
    );

    const now = Date.now();
    const inJoinWindow = now < joinFastScanUntil;

    // O(1) idle fast-path when SelectedChannelStore confirms no active voice call
    if (storeVoiceChannelId === null && !cachedDisconnectValid && !inJoinWindow) {
      const storeTrustworthy =
        voiceStoreConfirmedWorking ||
        (hasVoiceStoreListener && idleDomVerifiedEmpty && storeEpoch === verifiedIdleStoreEpoch);
      if (storeTrustworthy) {
        if (lastInCall) {
          connectedAt = null;
          cachedClickablePingEl = null;
          preferredVideoKey = null;
          closeVideoSender();
          lastInCall = false;
        }
        return finalizeState(buildIdleState(readIncomingCallState({ allowDialogScan: false })), sinceSeq);
      }
    }

    const shouldCheckIdleDom =
      inJoinWindow ||
      cachedDisconnectValid ||
      Boolean(storeVoiceChannelId) ||
      !idleDomVerifiedEmpty ||
      lastIdleDomScanAt === 0 ||
      now - lastIdleDomScanAt >= IDLE_DOM_SCAN_TTL_MS;

    let inCall = Boolean(cachedDisconnectValid || storeVoiceChannelId);
    if (!inCall && shouldCheckIdleDom) {
      lastIdleDomScanAt = now;
      const disconnectOnly = getCachedButtons(false, inJoinWindow);
      inCall = Boolean(disconnectOnly.disconnect);
      if (!inCall && storeVoiceChannelId === null && !inJoinWindow) {
        idleDomVerifiedEmpty = true;
        verifiedIdleStoreEpoch = storeEpoch;
      } else if (inCall) {
        idleDomVerifiedEmpty = false;
      }
    } else if (inCall) {
      idleDomVerifiedEmpty = false;
    }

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
      const incomingState = readIncomingCallState({
        allowDialogScan: shouldCheckIdleDom || lastIncomingCall,
      });
      lastIncomingCall = Boolean(incomingState.incomingCall);
      return finalizeState(buildIdleState(incomingState), sinceSeq);
    }
    lastIncomingCall = false;
    cachedIncomingMatch = null;
    joinFastScanUntil = 0;
    // Only cancel DM navigation watcher; keep camera-enable watcher alive so Accept Video still turns camera on after connecting!
    cancelNavWatcher();

    const btns = getCachedButtons(true);
    const identity = getCurrentUserIdentity();
    const peers = getActivePeerVideos(identity);
    const channelName = resolveCallDisplayName(btns.disconnect, identity, peers);
    const myPing = readMyPing(btns.disconnect);
    const videoSignature = peers.map((item) => getVideoKey(item.el)).join('|');
    const storeSharing = isOwnScreenSharingFromStore();

    return finalizeState(
      {
        inCall: true,
        incomingCall: false,
        incomingCallerName: '',
        hasIncomingVideoButton: false,
        hasIncomingDeclineButton: false,
        channelName,
        muted: readMuteState(btns),
        deafened: readDeafState(btns),
        cameraOn: readCameraState(btns),
        hasCameraButton: Boolean(btns.camera),
        screenSharing: storeSharing !== null ? storeSharing : Boolean(btns.stopStream),
        hasScreenShareButton: Boolean(btns.stopStream || btns.startStream),
        visibleVideoCount: peers.length,
        videoSignature,
        senderActive: isSenderConnectionHealthy(),
        myPingMs: myPing.ms,
        myPingLevel: myPing.level,
        connectedAt,
      },
      sinceSeq
    );
  }

  function triggerElementClick(el) {
    if (!el || typeof el.click !== 'function') return false;
    el.click();
    return true;
  }

  function clickIncomingJoinAction(incoming, wantVideo) {
    if (!incoming) return { ok: false };
    cancelPendingJoinWatchers();
    invalidateIdleDomCache({ enableJoinFastScan: true });

    if (wantVideo && incoming.acceptVideoBtn) {
      triggerElementClick(incoming.acceptVideoBtn);
      cachedIncomingMatch = null;
      return { ok: true, usedFallback: false, cached: true };
    }
    const primaryBtn = incoming.acceptBtn || incoming.acceptVideoBtn;
    if (primaryBtn) {
      triggerElementClick(primaryBtn);
      cachedIncomingMatch = null;
      if (wantVideo && !incoming.acceptVideoBtn) {
        activeCamWatcherCleanup = waitForDomTarget(
          () => {
            const btns = getCachedButtons(true, true);
            return btns.camera && !isButtonDisabled(btns.camera) ? btns.camera : null;
          },
          (camBtn) => {
            if (!isCameraActive(camBtn)) {
              triggerElementClick(camBtn);
            }
          },
          {
            timeoutMs: 2800,
            fallbackPollMs: 40,
            coalesceMs: 16,
            onCleanup: (fn) => {
              if (activeCamWatcherCleanup === fn) activeCamWatcherCleanup = null;
            },
          }
        );
      }
      return { ok: true, usedFallback: Boolean(wantVideo && !incoming.acceptVideoBtn) };
    }
    if (incoming.dmLinkEl && typeof incoming.dmLinkEl.click === 'function') {
      triggerElementClick(incoming.dmLinkEl);
      cachedIncomingMatch = null;
      activeNavWatcherCleanup = waitForDomTarget(
        () => {
          const next = findIncomingCallElements({ allowDialogScan: true, preferCache: false });
          return next && (next.acceptBtn || next.acceptVideoBtn) ? next : null;
        },
        (next) => {
          clickIncomingJoinAction(next, wantVideo);
        },
        {
          timeoutMs: 2400,
          fallbackPollMs: 40,
          coalesceMs: 16,
          onCleanup: (fn) => {
            if (activeNavWatcherCleanup === fn) activeNavWatcherCleanup = null;
          },
        }
      );
      return { ok: true, navigatedDm: true };
    }
    return { ok: false };
  }

  function handleAction(payload) {
    const action = payload && typeof payload.action === 'string' ? payload.action : payload;
    if (action === 'accept-call' || action === 'accept-call-video' || action === 'decline-call') {
      const incoming = findIncomingCallElements({ allowDialogScan: true, preferCache: true });
      if (!incoming) return { ok: false };
      if (action === 'accept-call') {
        return clickIncomingJoinAction(incoming, false);
      }
      if (action === 'accept-call-video') {
        return clickIncomingJoinAction(incoming, true);
      }
      if (!incoming.declineBtn) return { ok: false };
      cancelPendingJoinWatchers();
      joinFastScanUntil = 0;
      invalidateIdleDomCache();
      incoming.declineBtn.click();
      cachedIncomingMatch = null;
      return { ok: true };
    }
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
    bridgeDisposed = true;
    preferredVideoKey = null;
    cachedIncomingMatch = null;
    cancelPendingJoinWatchers();
    detachStoreListeners();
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
    if (bridgeDisposed && method !== 'teardown') return null;
    switch (method) {
      case 'getState':
        return getState(payload);
      case 'action':
        return handleAction(payload);
      case 'startVideo':
        return startVideo(payload);
      case 'updateVideoTarget':
        return updateVideoTarget(payload);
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
