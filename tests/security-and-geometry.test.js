'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  isAllowedAction,
  isBridgeAction,
  isValidAccelerator,
  sanitizeSdpPayload,
  sanitizeIcePayload,
  tuneLoopbackSdp,
  MAX_SDP_LENGTH,
} = require('../src/shared/ipc-contract');
const {
  WINDOW_SIZES,
  VIDEO_CHROME_HEIGHT,
  MORE_DRAWER_HEIGHT,
  SETTINGS_DRAWER_HEIGHT,
  computeWindowSize,
  computeResizeBounds,
  computeVideoHeightFromWindowHeight,
  isRectVisibleOnDisplays,
  computeDefaultPosition,
} = require('../src/main/window-geometry');
const {
  DEFAULT_SHORTCUTS,
  getSupervisorStatePath,
  getReloadTriggerPath,
} = require('../src/main/config');
const { VALID_HWND_RE } = require('../src/main/win-desktop-pin');
const { triggerHotReload, readSupervisorState } = require('../scripts/reload');

test('ipc-contract validates allowed actions and blocks unknown ones', () => {
  assert.equal(isAllowedAction('toggle-mute'), true);
  assert.equal(isAllowedAction('hide'), true);
  assert.equal(isBridgeAction('hide'), false);
  assert.equal(isBridgeAction('toggle-screenshare'), true);
  assert.equal(isAllowedAction('eval("alert(1)")'), false);
  assert.equal(isAllowedAction(null), false);
});

test('ipc-contract validates accelerators and blocks dangerous single keys or injection', () => {
  for (const accel of Object.values(DEFAULT_SHORTCUTS)) {
    assert.equal(isValidAccelerator(accel), true, `Expected default shortcut valid: ${accel}`);
  }
  assert.equal(isValidAccelerator('CommandOrControl+Shift+F9'), true);
  assert.equal(isValidAccelerator('Alt+Space'), true);
  assert.equal(isValidAccelerator('A'), false);
  assert.equal(isValidAccelerator('Space'), false);
  assert.equal(isValidAccelerator('Ctrl+'), false);
  assert.equal(isValidAccelerator('Ctrl+Ctrl+M'), false);
  assert.equal(isValidAccelerator('Ctrl+M\nfoo'), false);
  assert.equal(isValidAccelerator('Ctrl+Alt'), false);
});

test('ipc-contract sanitizes WebRTC SDP & ICE payloads with sessionId', () => {
  assert.deepEqual(
    sanitizeSdpPayload({ type: 'answer', sdp: 'v=0\r\n', sessionId: 3 }, 'answer'),
    { type: 'answer', sdp: 'v=0\r\n', sessionId: 3 }
  );
  assert.equal(sanitizeSdpPayload({ type: 'offer', sdp: 'v=0\r\n' }, 'answer'), null);
  assert.equal(sanitizeSdpPayload({ type: 'answer', sdp: 'a'.repeat(MAX_SDP_LENGTH + 1) }, 'answer'), null);
  assert.equal(sanitizeSdpPayload({ type: 'answer', sdp: 'v=0', sessionId: -1 }, 'answer'), null);

  assert.deepEqual(
    sanitizeIcePayload({
      sessionId: 2,
      candidate: { candidate: 'candidate:1 1 UDP 1 127.0.0.1 9 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    }),
    {
      sessionId: 2,
      candidate: { candidate: 'candidate:1 1 UDP 1 127.0.0.1 9 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    }
  );
  assert.equal(sanitizeIcePayload({ sessionId: 0, candidate: { candidate: 'abc' } }), null);
});

test('window-geometry calculates exact dimensions for pure compact modes and drawers', () => {
  assert.deepEqual(computeWindowSize({ hasVideo: false }), WINDOW_SIZES.audio);
  assert.deepEqual(computeWindowSize({ hasVideo: true }), WINDOW_SIZES.video);

  assert.deepEqual(
    computeWindowSize({ hasVideo: true, moreOpen: true }),
    { width: WINDOW_SIZES.video.width, height: WINDOW_SIZES.video.height + MORE_DRAWER_HEIGHT }
  );

  assert.deepEqual(
    computeWindowSize({ hasVideo: false, moreOpen: true }),
    { width: WINDOW_SIZES.audio.width, height: WINDOW_SIZES.audio.height + MORE_DRAWER_HEIGHT }
  );

  assert.deepEqual(
    computeWindowSize({ hasVideo: true, settingsOpen: true }),
    { width: WINDOW_SIZES.video.width, height: WINDOW_SIZES.video.height + SETTINGS_DRAWER_HEIGHT }
  );

  // Settings takes precedence over more if both accidentally true
  assert.deepEqual(
    computeWindowSize({ hasVideo: true, settingsOpen: true, moreOpen: true }),
    { width: WINDOW_SIZES.video.width, height: WINDOW_SIZES.video.height + SETTINGS_DRAWER_HEIGHT }
  );

  // Custom width & video height round-trip cleanly
  const resized = computeWindowSize({
    hasVideo: true,
    customWidth: 420,
    customVideoHeight: 220,
    moreOpen: true,
  });
  assert.equal(resized.width, 420);
  assert.equal(resized.height, VIDEO_CHROME_HEIGHT + 220 + MORE_DRAWER_HEIGHT);
  assert.equal(
    computeVideoHeightFromWindowHeight({
      windowHeight: resized.height,
      moreOpen: true,
    }),
    220
  );

  const bounds = computeResizeBounds({ hasVideo: true });
  assert.equal(bounds.minHeight, VIDEO_CHROME_HEIGHT + 96);

  const workAreas = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  assert.equal(isRectVisibleOnDisplays({ x: 1500, y: 700, width: 264, height: 214 }, workAreas), true);
  assert.equal(isRectVisibleOnDisplays({ x: 3000, y: 700, width: 264, height: 214 }, workAreas), false);
  assert.deepEqual(computeDefaultPosition(264, 214, workAreas[0]), { x: 1636, y: 806 });
});

test('win-desktop-pin HWND regex accepts numeric handles only', () => {
  assert.equal(VALID_HWND_RE.test('12345678'), true);
  assert.equal(VALID_HWND_RE.test('123;calc.exe'), false);
  assert.equal(VALID_HWND_RE.test('-1'), false);
});

test('hot-reload script validates live supervisor state and writes trigger file', () => {
  const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-reload-'));
  try {
    const statePath = getSupervisorStatePath(tmpAppData);
    const triggerPath = getReloadTriggerPath(tmpAppData);
    fs.mkdirSync(path.dirname(statePath), { recursive: true });

    const missing = triggerHotReload({ appDataOverride: tmpAppData });
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, 'NO_LIVE_SUPERVISOR');

    fs.writeFileSync(
      statePath,
      JSON.stringify({ pid: process.pid, version: '2.4.0', projectRoot: 'C:\\tools\\app' }),
      'utf8'
    );
    const state = readSupervisorState(statePath);
    assert.equal(state.alive, true);

    const mismatch = triggerHotReload({
      appDataOverride: tmpAppData,
      expectedProjectRoot: 'C:\\other\\app',
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.reason, 'PATH_MISMATCH');

    const okRes = triggerHotReload({
      appDataOverride: tmpAppData,
      reason: 'unit-test',
      expectedProjectRoot: 'C:\\tools\\app',
    });
    assert.equal(okRes.ok, true);
    const triggerJson = JSON.parse(fs.readFileSync(triggerPath, 'utf8'));
    assert.equal(triggerJson.reason, 'unit-test');
    assert.equal(typeof triggerJson.nonce, 'string');
  } finally {
    fs.rmSync(tmpAppData, { recursive: true, force: true });
  }
});

function loadBridgeInVm({
  buttons = [],
  videos = [],
  currentUser = null,
  usersById = {},
  activeOwnStream = null,
  voiceChannelId = null,
  channelsById = {},
  domHeader = '',
} = {}) {
  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
    'utf8'
  );

  let streamSeq = 0;
  class FakeMediaStream {
    constructor(tracks = []) {
      streamSeq += 1;
      this.id = `ms-${streamSeq}`;
      this._tracks = tracks;
    }
    getVideoTracks() {
      return this._tracks;
    }
  }

  class FakeRTCPeerConnection {
    constructor() {
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      this.localDescription = { type: 'offer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' };
    }
    addTrack() {
      return {
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async () => {},
        replaceTrack: async () => {},
      };
    }
    async createOffer() {
      return { type: 'offer', sdp: this.localDescription.sdp };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
    close() {
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
    }
  }

  const mockWin = {
    webpackChunkdiscord_app: {
      push: (chunk) => {
        const fakeReq = {
          c: {
            m1: {
              exports: {
                A: {
                  getLastPing: () => 25,
                  getAveragePing: () => 28,
                },
                B: {
                  getCurrentUser: () => currentUser,
                  getUser: (id) => usersById[id] || null,
                },
                C: {
                  getCurrentUserActiveStream: () => activeOwnStream,
                  getActiveStreamForUser: () => activeOwnStream,
                },
                D: {
                  getVoiceChannelId: () => voiceChannelId,
                  getChannelId: () => voiceChannelId,
                },
                E: {
                  getChannel: (id) => channelsById[id] || null,
                  getDMFromUserId: () => null,
                },
              },
            },
          },
        };
        chunk[2](fakeReq);
      },
      pop: () => {},
    },
    getComputedStyle: (el) => ({ transform: el.__transform || 'none' }),
  };

  const mockDoc = {
    body: {
      querySelectorAll: () => [],
      querySelector: (sel) =>
        sel.includes('a[href*="/channels/"]') ? { textContent: 'Direct Messages' } : null,
    },
    querySelectorAll: (sel) => {
      if (sel === 'video') return videos;
      if (sel.includes('button[aria-label]')) return buttons;
      return [];
    },
    querySelector: (sel) =>
      sel.includes('main h1') && domHeader ? { textContent: domHeader } : null,
  };

  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    MediaStream: FakeMediaStream,
    RTCPeerConnection: FakeRTCPeerConnection,
    Symbol,
    Date,
    Math,
    Object,
    Array,
    Number,
    Boolean,
    String,
    Set,
  });

  const token = 'test-token-bridge';
  vm.runInContext(
    `(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify(token)}, false);`,
    ctx
  );

  return {
    FakeMediaStream,
    dispatch: (method, payload) => mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, method, payload),
  };
}

function makeFakeButton(label) {
  return {
    isConnected: true,
    getAttribute: (name) => (name === 'aria-label' ? label : null),
    closest: () => null,
    click: () => {},
  };
}

function makeFakeVideo(
  FakeMediaStream,
  { width, height, trackId, trackLabel, label = '', aria = '', cls = '', transform = 'none', ignored = false, tileButtons = [] }
) {
  const tile = {
    className: '',
    getAttribute: (name) => (name === 'aria-label' ? aria : null),
    querySelector: (sel) => (sel.includes('overlayTitle') && label ? { textContent: label } : null),
    querySelectorAll: () => tileButtons,
  };
  const track = {
    id: trackId,
    label: trackLabel,
    readyState: 'live',
    addEventListener: () => {},
    removeEventListener: () => {},
    getSettings: () => ({}),
  };
  return {
    readyState: 4,
    videoWidth: width,
    videoHeight: height,
    className: cls,
    __transform: transform,
    srcObject: new FakeMediaStream([track]),
    closest: (sel) => {
      if (ignored && sel.includes('[role="dialog"]')) return {};
      if (sel.includes('[class*="tile_"]')) return tile;
      return null;
    },
  };
}

test('discord-bridge resolves real DM peer username instead of "Direct Messages" and avoids "Stream 1"', async () => {
  const buttons = [makeFakeButton('Disconnect'), makeFakeButton('Mute')];
  const videos = [];
  const env = loadBridgeInVm({
    buttons,
    videos,
    currentUser: { id: 'u1', username: 'amrudzr', globalName: 'Amru' },
    usersById: { u2: { id: 'u2', username: 'sinta_dev', globalName: 'Sinta' } },
    voiceChannelId: 'dm-123',
    channelsById: { 'dm-123': { id: 'dm-123', type: 1, recipients: ['u1', 'u2'] } },
    domHeader: 'Direct Messages',
  });

  videos.push(
    makeFakeVideo(env.FakeMediaStream, {
      width: 1280,
      height: 720,
      trackId: 'peer-cam',
      trackLabel: 'remote-uuid',
      label: '',
    })
  );

  const state = env.dispatch('getState');
  assert.equal(state.channelName, 'Sinta');
  assert.equal('peerQualityLevel' in state, false);

  const started = await env.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(started.label, '');
});

test('discord-bridge always excludes own camera and own screen share, keeping only peer video', async () => {
  const buttons = [makeFakeButton('Disconnect'), makeFakeButton('Mute'), makeFakeButton('Stop Streaming')];
  const videos = [];
  const env = loadBridgeInVm({
    buttons,
    videos,
    currentUser: { id: 'u1', username: 'amrudzr', globalName: 'Amru' },
    activeOwnStream: { streamType: 'guild' },
  });

  videos.push(
    makeFakeVideo(env.FakeMediaStream, {
      width: 1920,
      height: 1080,
      trackId: 'own-scr-1',
      trackLabel: 'screen:0:0',
      label: 'Screen',
    }),
    makeFakeVideo(env.FakeMediaStream, {
      width: 1920,
      height: 1080,
      trackId: 'own-scr-2',
      trackLabel: 'remote-like-label',
      label: 'Amru',
    }),
    makeFakeVideo(env.FakeMediaStream, {
      width: 1280,
      height: 720,
      trackId: 'own-cam',
      trackLabel: 'webcam-1',
      label: 'Amru',
      cls: 'mirror',
    }),
    makeFakeVideo(env.FakeMediaStream, {
      width: 1920,
      height: 1080,
      trackId: 'picker-1',
      trackLabel: 'abc',
      label: 'Picker',
      ignored: true,
    }),
    makeFakeVideo(env.FakeMediaStream, {
      width: 1280,
      height: 720,
      trackId: 'peer-cam-1',
      trackLabel: '8f3c2d1e-uuid',
      label: 'Raka',
    })
  );

  const state = env.dispatch('getState');
  assert.equal(state.inCall, true);
  assert.equal(state.visibleVideoCount, 2);

  const started = await env.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(started.active, true);
  assert.equal(started.label, 'Raka');
  assert.equal(started.isOwn, false);
  assert.equal(started.streams.length, 2);
  assert.equal(started.streams[1].isOwn, true);
  assert.equal(started.streams[1].label, 'Amru');

  const ownSelected = await env.dispatch('startVideo', { selectedIndex: 1, userSwitched: true });
  assert.equal(ownSelected.reused, true);
  assert.equal(ownSelected.isOwn, true);
  assert.equal(ownSelected.label, 'Amru');
});

test('discord-bridge keeps peer screen share ahead of peer camera and excludes lone own screen share', async () => {
  const buttons = [makeFakeButton('Disconnect'), makeFakeButton('Stop Streaming')];
  const videos = [];
  const env = loadBridgeInVm({
    buttons,
    videos,
    currentUser: { id: 'u1', username: 'amrudzr', globalName: 'Amru' },
    activeOwnStream: { streamType: 'call' },
  });

  videos.push(
    makeFakeVideo(env.FakeMediaStream, {
      width: 1920,
      height: 1080,
      trackId: 'own-scr',
      trackLabel: 'window:12345:0',
      label: 'Amru',
    })
  );
  assert.equal(env.dispatch('getState').visibleVideoCount, 0);
  const noneRes = await env.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(noneRes.active, false);

  videos.push(
    makeFakeVideo(env.FakeMediaStream, {
      width: 1280,
      height: 720,
      trackId: 'peer-cam',
      trackLabel: 'uuid-cam',
      label: 'Budi',
    }),
    makeFakeVideo(env.FakeMediaStream, {
      width: 1920,
      height: 1080,
      trackId: 'peer-scr',
      trackLabel: 'uuid-scr',
      label: 'Budi Screen',
    })
  );
  assert.equal(env.dispatch('getState').visibleVideoCount, 2);
  const s2 = await env.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(s2.label, 'Budi Screen');
});

test('discord-bridge pins active remote stream unless user explicitly switches', async () => {
  const buttons = [makeFakeButton('Disconnect')];
  const videos = [];
  const env = loadBridgeInVm({ buttons, videos });

  videos.push(
    makeFakeVideo(env.FakeMediaStream, {
      width: 1280,
      height: 720,
      trackId: 'peer-a',
      trackLabel: 'uuid-a',
      label: 'Raka',
    })
  );
  const first = await env.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(first.label, 'Raka');

  videos.unshift(
    makeFakeVideo(env.FakeMediaStream, {
      width: 1920,
      height: 1080,
      trackId: 'peer-b',
      trackLabel: 'uuid-b',
      label: 'Sinta Screen',
    })
  );
  const stillPinned = await env.dispatch('startVideo', {
    selectedIndex: 0,
    userSwitched: false,
  });
  assert.equal(stillPinned.label, 'Raka');
  assert.equal(stillPinned.index, 1);

  // User clicks prev/next -> explicitly switches to Sinta Screen
  const switched = await env.dispatch('startVideo', {
    selectedIndex: 0,
    userSwitched: true,
  });
  assert.equal(switched.label, 'Sinta Screen');
  assert.equal(switched.index, 0);
});

test('discord-bridge ignores i18n Proxy and reads exact ms ping from clickablePing React Fiber', () => {
  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
    'utf8'
  );

  // Simulate Discord's catch-all i18n Proxy returning fake { locale, ast } for any method
  const fakeI18nProxy = new Proxy(
    { $$loader: {}, $$baseObject: {} },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return () => ({ locale: 'en-US', ast: [] });
      },
    }
  );

  const clickablePingEl = {
    isConnected: true,
    __reactFiber$test: {
      memoizedProps: {},
      return: {
        memoizedProps: { quality: 'fine' },
        return: {
          memoizedProps: { text: '26 ms' },
          return: null,
        },
      },
    },
  };

  const mockWin = {
    webpackChunkdiscord_app: {
      push: (chunk) => {
        chunk[2]({ c: { i18n: { exports: { default: fakeI18nProxy } } } });
      },
      pop: () => {},
    },
    getComputedStyle: () => ({ transform: 'none' }),
  };

  const mockDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelectorAll: (sel) => (sel.includes('button[aria-label]') ? [makeFakeButton('Disconnect')] : []),
    querySelector: (sel) => (sel.includes('clickablePing') ? clickablePingEl : null),
  };

  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    MediaStream: class {},
    Symbol,
    Date,
    Math,
    Object,
    Array,
    Number,
    Boolean,
    String,
    Set,
  });

  const token = 'test-ping-fiber';
  vm.runInContext(
    `(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify(token)}, false);`,
    ctx
  );

  const state = mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState');
  assert.equal(state.inCall, true);
  assert.equal(state.myPingMs, 26);
  assert.equal(state.myPingLevel, 'good');
});

test('discord-bridge reports mirrored state from video or parent wrapper CSS transform', async () => {
  const buttons = [makeFakeButton('Disconnect')];
  const videos = [];
  const env = loadBridgeInVm({ buttons, videos });

  const normalVideo = makeFakeVideo(env.FakeMediaStream, {
    width: 1280,
    height: 720,
    trackId: 'peer-normal',
    trackLabel: 'uuid-normal',
    label: 'Raka',
  });
  const parentMirroredVideo = makeFakeVideo(env.FakeMediaStream, {
    width: 1920,
    height: 1080,
    trackId: 'peer-flipped',
    trackLabel: 'uuid-flipped',
    label: 'Sinta',
  });
  parentMirroredVideo.parentElement = {
    className: '',
    __transform: 'matrix(-1, 0, 0, 1, 0, 0)',
    parentElement: null,
  };

  // Start on normal remote video -> mirrored: false
  videos.push(normalVideo);
  const resNormal = await env.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(resNormal.mirrored, false);

  // Add second stream (flipped), negotiate multi-stream connection (pins Raka at index 1)
  videos.unshift(parentMirroredVideo);
  const resBoth = await env.dispatch('startVideo', { selectedIndex: 0, userSwitched: false });
  assert.equal(resBoth.label, 'Raka');
  assert.equal(resBoth.mirrored, false);
  assert.equal(resBoth.streams.length, 2);

  // Switch to parent-flipped video -> reuses multi-stream connection cleanly without replaceTrack glitch
  const resMirrored = await env.dispatch('startVideo', { selectedIndex: 0, userSwitched: true });
  assert.equal(resMirrored.reused, true);
  assert.equal(resMirrored.label, 'Sinta');
  assert.equal(resMirrored.mirrored, true);
  assert.equal(Array.isArray(resMirrored.streams), true);
  assert.equal(resMirrored.streams.length, 2);
  assert.equal(resMirrored.streams[0].mirrored, true);
  assert.equal(resMirrored.streams[1].mirrored, false);
  assert.notEqual(resMirrored.streams[0].streamId, resMirrored.streams[1].streamId);
});

test('tuneLoopbackSdp configures b=AS and x-google bitrate params on all m=video sections without mutating RTX/audio', () => {
  const sampleSdp = [
    'v=0',
    'o=- 123 2 IN IP4 127.0.0.1',
    's=-',
    'c=IN IP4 0.0.0.0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=1',
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97 100',
    'a=rtcp:9 IN IP4 0.0.0.0',
    'a=rtpmap:96 VP8/90000',
    'a=rtpmap:97 rtx/90000',
    'a=fmtp:97 apt=96',
    'a=rtpmap:100 H264/90000',
    'a=fmtp:100 level-asymmetry-allowed=1;profile-level-id=42e01f',
    'm=video 9 UDP/TLS/RTP/SAVPF 98 99',
    'c=IN IP4 0.0.0.0',
    'a=rtpmap:98 VP9/90000',
    'a=fmtp:98 profile-id=0',
  ].join('\r\n');

  const tuned = tuneLoopbackSdp(sampleSdp);
  const twice = tuneLoopbackSdp(tuned);
  assert.equal(twice, tuned, 'tuneLoopbackSdp must be idempotent');

  const lines = tuned.split('\r\n');
  // Audio section remains untouched
  const audioIdx = lines.indexOf('m=audio 9 UDP/TLS/RTP/SAVPF 111');
  assert.equal(lines[audioIdx + 1], 'a=rtpmap:111 opus/48000/2');

  // First m=video has no c=IN line -> b=AS:15000 sits immediately before a=rtcp
  const v1Idx = lines.indexOf('m=video 9 UDP/TLS/RTP/SAVPF 96 97 100');
  assert.equal(lines[v1Idx + 1], 'b=AS:15000');
  assert.equal(lines[v1Idx + 2], 'a=rtcp:9 IN IP4 0.0.0.0');

  // Second m=video has c=IN -> b=AS:15000 sits right after c=IN
  const v2Idx = lines.indexOf('m=video 9 UDP/TLS/RTP/SAVPF 98 99');
  assert.equal(lines[v2Idx + 1], 'c=IN IP4 0.0.0.0');
  assert.equal(lines[v2Idx + 2], 'b=AS:15000');

  // Primary codecs get start/max bitrate params WITHOUT forced x-google-min-bitrate floor
  assert.equal(tuned.includes('x-google-min-bitrate'), false);
  assert.ok(lines.includes('a=fmtp:96 x-google-start-bitrate=4000;x-google-max-bitrate=15000'));
  assert.ok(
    lines.includes(
      'a=fmtp:100 level-asymmetry-allowed=1;profile-level-id=42e01f;x-google-start-bitrate=4000;x-google-max-bitrate=15000'
    )
  );
  assert.ok(
    lines.includes(
      'a=fmtp:98 profile-id=0;x-google-start-bitrate=4000;x-google-max-bitrate=15000'
    )
  );
  // RTX fmtp is preserved verbatim
  assert.ok(lines.includes('a=fmtp:97 apt=96'));
});

test('discord-bridge clones tracks with motion hint, prioritizes low-latency codecs, and applies active/standby tiers', async () => {
  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
    'utf8'
  );

  let sourceStoppedCount = 0;
  let cloneStoppedCount = 0;
  let cloneSeq = 0;
  const senderHistory = [];
  const codecPrefsApplied = [];
  let rejectFirstExtendedCall = true;

  class FakeMediaStream {
    constructor(tracks = []) {
      cloneSeq += 1;
      this.id = `ms-tier-${cloneSeq}`;
      this._tracks = tracks;
    }
    getVideoTracks() {
      return this._tracks;
    }
  }

  class FakeRTCRtpSender {
    static getCapabilities(kind) {
      if (kind !== 'video') return null;
      return {
        codecs: [
          { mimeType: 'video/AV1', clockRate: 90000 },
          { mimeType: 'video/VP9', clockRate: 90000 },
          { mimeType: 'video/rtx', clockRate: 90000 },
          { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'profile-level-id=42e01f' },
          { mimeType: 'video/VP8', clockRate: 90000 },
        ],
      };
    }
  }

  class FakeRTCPeerConnection {
    constructor() {
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      this.iceGatheringState = 'complete';
      this.localDescription = { type: 'offer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' };
      this._senders = [];
      this._transceivers = [];
    }
    addTrack(track) {
      const idx = this._senders.length;
      const sender = {
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async (params) => {
          const enc = (params.encodings && params.encodings[0]) || {};
          if (rejectFirstExtendedCall && enc.scalabilityMode === 'L1T1') {
            rejectFirstExtendedCall = false;
            throw new Error('scalabilityMode unsupported');
          }
          senderHistory.push({
            idx,
            active: enc.active,
            maxBitrate: enc.maxBitrate,
            maxFramerate: enc.maxFramerate,
            scaleResolutionDownBy: enc.scaleResolutionDownBy,
            scalabilityMode: enc.scalabilityMode,
            priority: enc.priority,
          });
        },
      };
      this._senders.push(sender);
      this._transceivers.push({
        sender,
        setCodecPreferences: (list) => {
          codecPrefsApplied.push(list.map((c) => c.mimeType));
        },
      });
      return sender;
    }
    getTransceivers() {
      return this._transceivers;
    }
    async createOffer() {
      return { type: 'offer', sdp: this.localDescription.sdp };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
    close() {
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
    }
  }

  function makeClonableVideo(trackId, label, areaW, areaH) {
    const sourceTrack = {
      id: trackId,
      label: `uuid-${trackId}`,
      readyState: 'live',
      contentHint: '',
      addEventListener: () => {},
      removeEventListener: () => {},
      getSettings: () => ({}),
      stop: () => {
        sourceStoppedCount += 1;
      },
      clone: () => {
        const cloned = {
          id: `${trackId}-clone`,
          label: `uuid-${trackId}`,
          readyState: 'live',
          contentHint: '',
          addEventListener: () => {},
          removeEventListener: () => {},
          stop: () => {
            cloneStoppedCount += 1;
          },
        };
        return cloned;
      },
    };
    const tile = {
      className: '',
      getAttribute: () => null,
      querySelector: () => ({ textContent: label }),
      querySelectorAll: () => [],
    };
    return {
      readyState: 4,
      videoWidth: areaW,
      videoHeight: areaH,
      className: '',
      __transform: 'none',
      srcObject: new FakeMediaStream([sourceTrack]),
      closest: (sel) => (sel.includes('[class*="tile_"]') ? tile : null),
    };
  }

  const buttons = [makeFakeButton('Disconnect')];
  const videos = [
    makeClonableVideo('v1', 'Peer One', 1920, 1080),
    makeClonableVideo('v2', 'Peer Two', 1280, 720),
  ];

  const mockWin = { getComputedStyle: () => ({ transform: 'none' }) };
  const mockDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelectorAll: (sel) => {
      if (sel === 'video') return videos;
      if (sel.includes('button[aria-label]')) return buttons;
      return [];
    },
    querySelector: () => null,
  };

  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    MediaStream: FakeMediaStream,
    RTCPeerConnection: FakeRTCPeerConnection,
    RTCRtpSender: FakeRTCRtpSender,
    Symbol,
    Date,
    Math,
    Object,
    Array,
    Number,
    Boolean,
    String,
    Set,
  });

  const token = 'test-tier-token';
  vm.runInContext(
    `(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify(token)}, false);`,
    ctx
  );

  // Start with index 0 active -> sender 0 gets active 10 Mbps/60fps even when first extended call falls back,
  // sender 1 is paused (active: false) for 0% background encoding cost
  const started = await mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'startVideo', {
    selectedIndex: 0,
  });
  assert.equal(started.active, true);
  assert.equal(videos[0].srcObject.getVideoTracks()[0].contentHint, '', 'Discord original track must stay untouched');
  assert.equal(codecPrefsApplied[0][0], 'video/VP8');
  assert.equal(codecPrefsApplied[0][1], 'video/H264');

  const lastForIdx0 = senderHistory.filter((e) => e.idx === 0).pop();
  const lastForIdx1 = senderHistory.filter((e) => e.idx === 1).pop();
  assert.equal(lastForIdx0.active, true);
  assert.equal(lastForIdx0.maxBitrate, 10_000_000);
  assert.equal(lastForIdx0.maxFramerate, 60);
  assert.equal(lastForIdx0.scaleResolutionDownBy, 1);
  assert.equal(lastForIdx1.active, false);

  // Switching to slot 1 promotes slot 1 and pauses slot 0 without closing connection
  senderHistory.length = 0;
  const switched = await mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'startVideo', {
    selectedIndex: 1,
    userSwitched: true,
  });
  assert.equal(switched.reused, true);
  const promoted = senderHistory.filter((e) => e.idx === 1).pop();
  const demoted = senderHistory.filter((e) => e.idx === 0).pop();
  assert.equal(promoted.active, true);
  assert.equal(promoted.maxBitrate, 10_000_000);
  assert.equal(promoted.maxFramerate, 60);
  assert.equal(demoted.active, false);

  // Stopping stops ONLY cloned tracks, never Discord's own tracks
  mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'stopVideo');
  assert.equal(cloneStoppedCount, 2);
  assert.equal(sourceStoppedCount, 0);
});

test('install.ps1 and uninstall.ps1 are BOM-free pure ASCII safe for Windows PowerShell 5.1 irm | iex', () => {
  for (const name of ['install.ps1', 'uninstall.ps1']) {
    const filePath = path.resolve(__dirname, '..', name);
    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length > 0, `${name} must not be empty`);

    // Reject UTF-8, UTF-16 LE, and UTF-16 BE BOMs
    const hasUtf8Bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    const hasUtf16Le = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe;
    const hasUtf16Be = buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff;
    assert.equal(hasUtf8Bom, false, `${name} must not start with UTF-8 BOM`);
    assert.equal(hasUtf16Le, false, `${name} must not start with UTF-16 LE BOM`);
    assert.equal(hasUtf16Be, false, `${name} must not start with UTF-16 BE BOM`);
    assert.equal(buf[0], 0x23, `${name} must start directly with '#' (0x23)`);

    // Enforce 7-bit pure ASCII across the whole file
    for (let i = 0; i < buf.length; i += 1) {
      const b = buf[i];
      const validAscii = b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e);
      assert.equal(validAscii, true, `${name} contains non-ASCII or control byte 0x${b.toString(16)} at offset ${i}`);
    }
  }
});
