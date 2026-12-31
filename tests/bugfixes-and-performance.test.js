'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const {
  PIN_SCRIPT_PATH,
  extractCSharpSource,
  buildPinHelperHash,
  findCscCompiler,
  getPinHelperBinaryPath,
  ensureCompiledPinHelper,
} = require('../src/main/win-desktop-pin');
const {
  isValidExtraHeight,
  isAllowedFeatureQuery,
} = require('../src/shared/ipc-contract');
const { sanitizeConfigSetting } = require('../src/main/config');

const BRIDGE_SRC = fs.readFileSync(
  path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
  'utf8'
);

function createBridgeTestEnv({
  inCall = false,
  withStores = true,
  buttonCount = 300,
  videosSpec = [],
  voiceChannelId = null,
  createOfferHook = null,
} = {}) {
  let fakeNow = 1_700_000_000_000;
  let qsaCalls = 0;
  let fullButtonQsaCalls = 0;
  let computedStyleCalls = 0;
  let streamSeq = 0;
  let cloneStoppedCount = 0;
  let currentVoiceChannelId = voiceChannelId !== null ? voiceChannelId : inCall ? 'vc-1' : null;
  let selfMute = false;
  let selfDeaf = false;
  const changeListeners = new Set();
  const senderRecords = [];
  const endedListeners = [];

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() {
      return fakeNow;
    }
  }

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
      this.iceGatheringState = 'complete';
      this.localDescription = {
        type: 'offer',
        sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nc=IN IP4 0.0.0.0\r\n',
      };
    }
    addTrack(track, stream) {
      const rec = {
        trackId: track.id,
        streamId: stream.id,
        params: {
          degradationPreference: 'balanced',
          encodings: [{ active: true, maxBitrate: undefined, maxFramerate: undefined, scaleResolutionDownBy: 1 }],
        },
      };
      senderRecords.push(rec);
      return {
        getParameters: () => JSON.parse(JSON.stringify(rec.params)),
        setParameters: async (next) => {
          rec.params = JSON.parse(JSON.stringify(next));
        },
      };
    }
    async createOffer() {
      if (typeof createOfferHook === 'function') {
        await createOfferHook();
      }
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

  const panelButtons = [];
  const voicePanel = {
    querySelectorAll: (sel) => (sel.includes('button[aria-label]') ? panelButtons : []),
    querySelector: () => null,
    parentElement: null,
  };

  const buttons = [];
  for (let i = 0; i < buttonCount; i += 1) {
    buttons.push({
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? `Other ${i}` : null),
      closest: () => null,
      click: () => {},
    });
  }

  if (inCall) {
    const mkBtn = (label) => ({
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? label : null),
      closest: () => voicePanel,
      click: () => {},
    });
    panelButtons.push(
      mkBtn('Disconnect'),
      mkBtn('Mute'),
      mkBtn('Deafen'),
      mkBtn('Turn On Camera'),
      mkBtn('Share Your Screen')
    );
    buttons.push(...panelButtons);
  }

  const videos = videosSpec.map((spec, i) => {
    const tile = {
      className: spec.isScreen ? 'tile_1 screenShare_1' : 'tile_1',
      getAttribute: (name) => (name === 'aria-label' ? (spec.aria || spec.label || '') : null),
      querySelector: (sel) =>
        sel.includes('overlayTitle') && spec.label ? { textContent: spec.label } : null,
      querySelectorAll: () => [],
    };
    const track = {
      id: spec.trackId || `t-${i}`,
      label: spec.trackLabel || `remote-${i}`,
      readyState: 'live',
      addEventListener: (ev, fn) => {
        if (ev === 'ended') endedListeners.push(fn);
      },
      removeEventListener: () => {},
      getSettings: () => ({}),
      clone: () => ({
        id: `${spec.trackId || `t-${i}`}-clone`,
        label: spec.trackLabel || `remote-${i}`,
        readyState: 'live',
        addEventListener: (ev, fn) => {
          if (ev === 'ended') endedListeners.push(fn);
        },
        removeEventListener: () => {},
        stop: () => {
          cloneStoppedCount += 1;
        },
      }),
    };
    return {
      readyState: 4,
      videoWidth: spec.width,
      videoHeight: spec.height,
      className: 'vid_1',
      parentElement: { className: 'wrap_1', parentElement: null },
      srcObject: new FakeMediaStream([track]),
      closest: (sel) => {
        if (sel.includes('[role="dialog"]')) return null;
        if (sel.includes('[class*="tile_"]')) return tile;
        return null;
      },
    };
  });

  const stores = {
    A: { getName: () => 'RTCConnectionStore', getLastPing: () => 24 },
    B: {
      getName: () => 'UserStore',
      getCurrentUser: () => ({ id: 'me', username: 'amru', globalName: 'Amru' }),
      getUser: () => null,
    },
    C: {
      getName: () => 'ApplicationStreamingStore',
      getCurrentUserActiveStream: () => null,
      addChangeListener: (fn) => changeListeners.add(fn),
      removeChangeListener: (fn) => changeListeners.delete(fn),
    },
    D: {
      getName: () => 'SelectedChannelStore',
      getVoiceChannelId: () => currentVoiceChannelId,
      getChannelId: () => currentVoiceChannelId,
      addChangeListener: (fn) => changeListeners.add(fn),
      removeChangeListener: (fn) => changeListeners.delete(fn),
    },
    E: {
      getName: () => 'ChannelStore',
      getChannel: (id) => (id ? { id, type: 2, name: 'General' } : null),
      getDMFromUserId: () => null,
    },
    F: {
      getName: () => 'MediaEngineStore',
      isSelfMute: () => selfMute,
      isSelfDeaf: () => selfDeaf,
      isVideoEnabled: () => false,
      addChangeListener: (fn) => changeListeners.add(fn),
      removeChangeListener: (fn) => changeListeners.delete(fn),
    },
  };

  const mockWin = {
    webpackChunkdiscord_app: withStores
      ? {
          push: (chunk) => chunk[2]({ c: { m1: { exports: stores } } }),
          pop: () => {},
        }
      : undefined,
    getComputedStyle: () => {
      computedStyleCalls += 1;
      return { transform: 'none' };
    },
  };

  const mockDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelectorAll: (sel) => {
      qsaCalls += 1;
      if (sel === 'video') return videos;
      if (sel.includes('button[aria-label]')) {
        fullButtonQsaCalls += 1;
        return buttons;
      }
      if (sel.includes('panels_')) return inCall ? [voicePanel] : [];
      return [];
    },
    querySelector: () => null,
  };

  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    MediaStream: FakeMediaStream,
    RTCPeerConnection: FakeRTCPeerConnection,
    Symbol,
    Date: FakeDate,
    Math,
    Object,
    Array,
    Number,
    Boolean,
    String,
    Set,
    WeakMap,
  });

  const token = 'audit-test-token';
  vm.runInContext(
    `(function(__DMP_TOKEN__, __DMP_REPLACE__){${BRIDGE_SRC}\n})(${JSON.stringify(token)}, false);`,
    ctx
  );

  return {
    dispatch: (method, payload) => mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, method, payload),
    advanceMs: (ms) => {
      fakeNow += ms;
    },
    setMute: (v) => {
      selfMute = v;
      for (const fn of changeListeners) fn();
    },
    fireTrackEnded: () => {
      for (const fn of endedListeners.splice(0)) fn();
    },
    getMetrics: () => ({
      qsaCalls,
      fullButtonQsaCalls,
      computedStyleCalls,
      senderRecords,
      cloneStoppedCount,
      listenerCount: changeListeners.size,
    }),
    resetMetrics: () => {
      qsaCalls = 0;
      fullButtonQsaCalls = 0;
      computedStyleCalls = 0;
    },
  };
}

test('PERF-03: idle fast-path performs 0 DOM queries and removes Flux listeners on teardown', () => {
  const env = createBridgeTestEnv({ inCall: false, withStores: true, buttonCount: 1500 });
  const initial = env.dispatch('getState');
  assert.equal(initial.inCall, false);
  assert.equal(initial.senderActive, false);

  env.resetMetrics();
  for (let i = 0; i < 40; i += 1) {
    env.advanceMs(2000);
    const res = env.dispatch('getState', { sinceSeq: initial.seq });
    assert.equal(res.unchanged, true);
    assert.equal(res.seq, initial.seq);
  }
  assert.equal(env.getMetrics().qsaCalls, 0);
  env.dispatch('teardown');
  assert.equal(env.getMetrics().listenerCount, 0);
});

test('PERF-03 & PERF-04: delta state, DOM fallback throttle, and WeakMap getComputedStyle cache', () => {
  const fallback = createBridgeTestEnv({ inCall: false, withStores: false, buttonCount: 800 });
  const s0 = fallback.dispatch('getState');
  fallback.resetMetrics();
  for (let i = 0; i < 5; i += 1) {
    fallback.advanceMs(1000);
    fallback.dispatch('getState', { sinceSeq: s0.seq });
  }
  assert.equal(fallback.getMetrics().fullButtonQsaCalls <= 2, true);

  const incall = createBridgeTestEnv({
    inCall: true,
    withStores: true,
    videosSpec: [
      { width: 1280, height: 720, label: 'Peer A' },
      { width: 1280, height: 720, label: 'Peer B' },
    ],
  });
  const s1 = incall.dispatch('getState');
  assert.equal(s1.muted, false);
  assert.equal(incall.dispatch('getState', { sinceSeq: s1.seq }).unchanged, true);

  incall.setMute(true);
  const s2 = incall.dispatch('getState', { sinceSeq: s1.seq });
  assert.equal(s2.muted, true);
  assert.equal(s2.seq > s1.seq, true);

  incall.resetMetrics();
  for (let i = 0; i < 6; i += 1) {
    incall.advanceMs(650);
    incall.dispatch('getState', { sinceSeq: s2.seq });
  }
  assert.equal(incall.getMetrics().computedStyleCalls, 0);
  assert.equal(incall.getMetrics().fullButtonQsaCalls, 0);
});

test('BUG-01: getState reports senderActive=false when track ends even if video DOM stays identical', async () => {
  const env = createBridgeTestEnv({
    inCall: true,
    withStores: true,
    videosSpec: [{ width: 1280, height: 720, label: 'Peer A', trackId: 't-same' }],
  });
  const started = await env.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(started.active, true);

  const healthy = env.dispatch('getState');
  assert.equal(healthy.visibleVideoCount, 1);
  assert.equal(healthy.senderActive, true);

  env.fireTrackEnded();
  const healed = env.dispatch('getState', { sinceSeq: healthy.seq });
  assert.equal(healed.unchanged, undefined);
  assert.equal(healed.visibleVideoCount, 1);
  assert.equal(healed.senderActive, false);
});

test('BUG-02: startVideo cleans up cloned tracks when createOffer throws or teardown runs mid-await', async () => {
  const envThrow = createBridgeTestEnv({
    inCall: true,
    withStores: true,
    videosSpec: [{ width: 1280, height: 720, label: 'Peer A' }],
    createOfferHook: async () => {
      throw new Error('simulated WebRTC failure');
    },
  });
  const failed = await envThrow.dispatch('startVideo', { selectedIndex: 0 });
  assert.equal(failed.active, false);
  assert.equal(envThrow.getMetrics().cloneStoppedCount, 1);
  assert.equal(envThrow.dispatch('getState').senderActive, false);

  let releaseOffer;
  const offerGate = new Promise((resolve) => {
    releaseOffer = resolve;
  });
  const envTeardown = createBridgeTestEnv({
    inCall: true,
    withStores: true,
    videosSpec: [{ width: 1280, height: 720, label: 'Peer A' }],
    createOfferHook: async () => offerGate,
  });
  const pending = envTeardown.dispatch('startVideo', { selectedIndex: 0 });
  envTeardown.dispatch('teardown');
  releaseOffer();
  const res = await pending;
  assert.equal(res.active, false);
  assert.equal(envTeardown.getMetrics().cloneStoppedCount, 1);
});

test('PERF-01: single-active WebRTC sender adapts fps/scale dynamically and updates live on resize', async () => {
  const env = createBridgeTestEnv({
    inCall: true,
    withStores: true,
    videosSpec: [
      { width: 1920, height: 1080, label: 'Screen', isScreen: true, aria: 'Screen live stream' },
      { width: 1280, height: 720, label: 'Cam 1' },
      { width: 1280, height: 720, label: 'Cam 2' },
    ],
  });
  const started = await env.dispatch('startVideo', {
    selectedIndex: 1,
    userSwitched: true,
    targetWidth: 246,
    targetHeight: 126,
    cssWidth: 246,
  });
  assert.equal(started.count, 3);
  const recs = env.getMetrics().senderRecords;
  assert.equal(recs.filter((r) => r.params.encodings[0].active === true).length, 1);
  assert.equal(recs[1].params.encodings[0].maxFramerate, 30);
  assert.equal(recs[1].params.encodings[0].scaleResolutionDownBy, 1.5);
  assert.equal(recs[1].params.encodings[0].maxBitrate, 1_800_000);
  assert.equal(recs[0].params.encodings[0].active, false);

  await env.dispatch('updateVideoTarget', { targetWidth: 502, targetHeight: 320, cssWidth: 502 });
  assert.equal(recs[1].params.encodings[0].maxFramerate, 60);
});

test('BUG-03: controller registers only toggleMiniplayer while idle and adds 7 call shortcuts in-call', async () => {
  const registered = new Map();
  const ipcListeners = new Map();
  const appEmitter = new EventEmitter();
  let mockBridgeState = { inCall: false, visibleVideoCount: 0, senderActive: false, seq: 1 };

  class FakeWc extends EventEmitter {
    constructor() {
      super();
      this._destroyed = false;
    }
    isDestroyed() {
      return this._destroyed;
    }
    getURL() {
      return 'https://discord.com/channels/@me';
    }
    setBackgroundThrottling() {}
    send() {}
    setWindowOpenHandler() {}
    async executeJavaScript(expr) {
      if (expr.includes('"getState"')) return mockBridgeState;
      return null;
    }
  }

  class FakeBrowserWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = new FakeWc();
      this._visible = true;
    }
    isDestroyed() {
      return false;
    }
    isVisible() {
      return this._visible;
    }
    isMinimized() {
      return false;
    }
    getPosition() {
      return [100, 100];
    }
    getBounds() {
      return { x: 100, y: 100, width: 292, height: 78 };
    }
    setPosition() {}
    setBounds() {}
    setMinimumSize() {}
    setMaximumSize() {}
    setAlwaysOnTop() {}
    setOpacity() {}
    setVisibleOnAllWorkspaces() {}
    loadFile() {}
    showInactive() {
      this._visible = true;
      this.emit('show');
    }
    hide() {
      this._visible = false;
      this.emit('hide');
    }
    destroy() {
      this._visible = false;
      this.emit('closed');
    }
  }

  const fakeWin = new FakeBrowserWindow();
  const screenEmitter = new EventEmitter();
  screenEmitter.getAllDisplays = () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  screenEmitter.getPrimaryDisplay = () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 });
  screenEmitter.getDisplayMatching = () => ({ scaleFactor: 1 });
  screenEmitter.getCursorScreenPoint = () => ({ x: 0, y: 0 });

  const electronStub = {
    app: Object.assign(appEmitter, { isReady: () => true, whenReady: async () => {} }),
    ipcMain: {
      on: (ch, fn) => ipcListeners.set(ch, fn),
      removeListener: (ch) => ipcListeners.delete(ch),
    },
    globalShortcut: {
      register: (accel, fn) => {
        registered.set(accel, fn);
        return true;
      },
      unregister: (accel) => registered.delete(accel),
    },
    BrowserWindow: Object.assign(FakeBrowserWindow, { getAllWindows: () => [fakeWin] }),
    screen: screenEmitter,
  };

  const origLoad = Module._load;
  const ctrlPath = require.resolve('../src/main/controller');
  const winPath = require.resolve('../src/main/miniplayer-window');
  const pinPath = require.resolve('../src/main/win-desktop-pin');
  const saved = new Map([
    [ctrlPath, require.cache[ctrlPath]],
    [winPath, require.cache[winPath]],
    [pinPath, require.cache[pinPath]],
  ]);

  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') return electronStub;
    return origLoad.call(this, request, parent, isMain);
  };
  delete require.cache[ctrlPath];
  delete require.cache[winPath];
  require.cache[pinPath] = {
    id: pinPath,
    filename: pinPath,
    loaded: true,
    exports: { setWindowPinnedAllDesktops: async () => ({ ok: true, result: 'PINNED' }) },
  };

  const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-ctrl-appdata-'));
  const prevAppData = process.env.APPDATA;
  process.env.APPDATA = tmpAppData;
  let controller;
  try {
    const { createController } = require('../src/main/controller');
    controller = createController({ prevMainWindow: fakeWin });
    controller.start();
    // Idle: ONLY toggleMiniplayer is registered
    assert.equal(registered.size, 1);
    assert.equal(registered.has('CommandOrControl+Shift+M'), true);

    // Join call -> all 8 registered
    mockBridgeState = { inCall: true, visibleVideoCount: 0, senderActive: false, seq: 2 };
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(registered.size, 8);
    assert.equal(registered.has('CommandOrControl+Alt+L'), true);

    controller.dispose({ forReload: true });
    assert.equal(registered.size, 0);
  } finally {
    if (controller) controller.dispose({ forReload: false });
    if (prevAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = prevAppData;
    fs.rmSync(tmpAppData, { recursive: true, force: true });
    Module._load = origLoad;
    for (const [k, v] of saved.entries()) {
      if (v) require.cache[k] = v;
      else delete require.cache[k];
    }
  }
});

test('BUG-04, ARCH-01 & ARCH-02: monitor removal clamps window, drag locks bounds without setPosition, auto-fit drawer height, and schema validation', async () => {
  assert.equal(isValidExtraHeight(0), true);
  assert.equal(isValidExtraHeight(300), true);
  assert.equal(isValidExtraHeight(900), false);
  assert.equal(isValidExtraHeight(-1), false);
  assert.equal(isAllowedFeatureQuery('videoStats'), true);
  assert.equal(isAllowedFeatureQuery('arbitraryEval'), false);
  assert.equal(sanitizeConfigSetting('opacity', 0.1).value, 0.3);
  assert.equal(sanitizeConfigSetting('unknownKey', true).ok, false);

  const screenEmitter = new EventEmitter();
  let displays = [
    { workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  let cursorPoint = { x: 100, y: 100 };
  screenEmitter.getAllDisplays = () => displays;
  screenEmitter.getPrimaryDisplay = () => displays[0];
  screenEmitter.getCursorScreenPoint = () => ({ ...cursorPoint });

  let setPositionCalls = 0;
  let lastBounds = null;
  const sentMessages = [];
  const throttlingCalls = [];

  class FakeBrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this._visible = false;
      this._bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.webContents = {
        send: (ch, p) => sentMessages.push({ ch, p }),
        on: () => {},
        setWindowOpenHandler: () => {},
        setBackgroundThrottling: (v) => throttlingCalls.push(v),
      };
    }
    isDestroyed() {
      return false;
    }
    isVisible() {
      return this._visible;
    }
    getPosition() {
      return [this._bounds.x, this._bounds.y];
    }
    getBounds() {
      return { ...this._bounds };
    }
    setPosition(x, y) {
      setPositionCalls += 1;
      this._bounds.x = x;
      this._bounds.y = y;
    }
    setBounds(b) {
      lastBounds = { ...b };
      this._bounds = { ...b };
    }
    setMinimumSize() {}
    setMaximumSize() {}
    setAlwaysOnTop() {}
    setOpacity() {}
    setVisibleOnAllWorkspaces() {}
    loadFile() {}
    showInactive() {
      this._visible = true;
      this.emit('show');
    }
    hide() {
      this._visible = false;
      this.emit('hide');
    }
    destroy() {
      this._visible = false;
      this.emit('closed');
    }
  }

  const origLoad = Module._load;
  const winPath = require.resolve('../src/main/miniplayer-window');
  const pinPath = require.resolve('../src/main/win-desktop-pin');
  const savedWin = require.cache[winPath];
  const savedPin = require.cache[pinPath];

  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') return { BrowserWindow: FakeBrowserWindow, screen: screenEmitter };
    return origLoad.call(this, request, parent, isMain);
  };
  delete require.cache[winPath];
  require.cache[pinPath] = {
    id: pinPath,
    filename: pinPath,
    loaded: true,
    exports: { setWindowPinnedAllDesktops: async () => ({ ok: true, result: 'PINNED' }) },
  };

  const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-win-appdata-'));
  const prevAppData = process.env.APPDATA;
  process.env.APPDATA = tmpAppData;
  try {
    const { MiniplayerWindowController } = require('../src/main/miniplayer-window');
    const mp = new MiniplayerWindowController();
    assert.equal(mp.config.opacity, 1);
    mp.config.customWidth = null;
    mp.config.customVideoHeight = null;
    mp.config.x = 2200;
    mp.config.y = 200;
    mp.updateCallState({ inCall: true, visibleVideoCount: 0 });
    assert.equal(mp.win.opts.webPreferences.backgroundThrottling, true);

    // Unplug second monitor -> window clamped back to primary display with locked dimensions via setBounds
    displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
    screenEmitter.emit('display-removed');
    assert.equal(setPositionCalls, 0);
    assert.equal(lastBounds !== null && lastBounds.x < 1920, true);
    assert.equal(lastBounds.width, 220);
    assert.equal(lastBounds.height, 78);

    // Drag moves window strictly via setBounds with locked dimensions (never setPosition)
    const startX = lastBounds.x;
    const startY = lastBounds.y;
    mp.startDrag();
    cursorPoint = { x: 180, y: 150 };
    await new Promise((r) => setTimeout(r, 45));
    mp.stopDrag();
    assert.equal(setPositionCalls, 0);
    assert.equal(lastBounds.x, startX + 80);
    assert.equal(lastBounds.y, startY + 50);
    assert.equal(lastBounds.width, 220);
    assert.equal(lastBounds.height, 78);

    // Auto-fit drawer height expands window dynamically beyond hardcoded 44px
    mp.setMoreOpen(true);
    mp.setMeasuredExtraHeight(96);
    assert.equal(lastBounds.height, 78 + 96);

    // Anti-echo opacity + manual-hide destroy timer + hidden IPC skip
    const countBefore = sentMessages.length;
    mp.setOpacity(0.75);
    assert.equal(sentMessages.length, countBefore);
    mp.manuallyHidden = true;
    mp.hide();
    assert.equal(Boolean(mp.destroyTimer), true);
    mp.updateCallState({ inCall: true, muted: true });
    assert.equal(sentMessages.length, countBefore);

    mp.destroy();
  } finally {
    if (prevAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = prevAppData;
    fs.rmSync(tmpAppData, { recursive: true, force: true });
    Module._load = origLoad;
    if (savedWin) require.cache[winPath] = savedWin;
    else delete require.cache[winPath];
    if (savedPin) require.cache[pinPath] = savedPin;
    else delete require.cache[pinPath];
  }
});

test('PERF-05: win-desktop-pin extracts valid C# source and caches compiled native helper', async () => {
  const ps1 = fs.readFileSync(PIN_SCRIPT_PATH, 'utf8');
  const cs = extractCSharpSource(ps1);
  assert.equal(cs.includes('class VirtualDesktopPinHelper'), true);
  assert.equal(cs.includes('public static int Main(string[] args)'), true);
  const hash = buildPinHelperHash(cs);
  assert.match(hash, /^[a-f0-9]{8}$/);

  const tmpBinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-pinbin-'));
  try {
    const expectedPath = getPinHelperBinaryPath(cs, tmpBinDir);
    if (process.platform === 'win32' && findCscCompiler()) {
      const exePath = await ensureCompiledPinHelper({ binDir: tmpBinDir, bypassCache: true });
      assert.equal(exePath, expectedPath);
      const outNative = execFileSync(exePath, ['0', 'status'], { encoding: 'utf8', windowsHide: true }).trim();
      assert.match(outNative, /^(NO_VIEW:|ERROR:|UNPINNED|PINNED)/);
    }
  } finally {
    fs.rmSync(tmpBinDir, { recursive: true, force: true });
  }
});

test('remote peer track with deviceId is never misclassified as own camera; own mirrored/named cam uses own displayName', async () => {
  const { WINDOW_SIZES } = require('../src/main/window-geometry');
  const { DEFAULT_CONFIG } = require('../src/main/config');
  assert.deepEqual(WINDOW_SIZES.audio, { width: 220, height: 78 });
  assert.deepEqual(WINDOW_SIZES.video, { width: 220, height: 184 });
  assert.equal(DEFAULT_CONFIG.opacity, 1);

  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
    'utf8'
  );
  let seq = 0;
  class FakeMediaStream {
    constructor(tracks = []) {
      seq += 1;
      this.id = `own-ms-${seq}`;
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
      this.iceGatheringState = 'complete';
      this.localDescription = { type: 'offer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' };
    }
    addTrack() {
      return { getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} };
    }
    async createOffer() {
      return { type: 'offer', sdp: this.localDescription.sdp };
    }
    async setLocalDescription(d) {
      this.localDescription = d;
    }
    close() {}
  }

  // Remote peer track carrying a non-empty deviceId (as Electron/Discord can emit) MUST stay remote!
  const peerVideo = {
    readyState: 4,
    videoWidth: 1280,
    videoHeight: 720,
    className: '',
    parentElement: null,
    srcObject: new FakeMediaStream([{
      id: 'remote-t',
      label: 'remote-uuid',
      readyState: 'live',
      addEventListener: () => {},
      removeEventListener: () => {},
      getSettings: () => ({ deviceId: 'electron-synthetic-id' }),
    }]),
    closest: (sel) =>
      sel.includes('[class*="tile_"]')
        ? {
            className: '',
            getAttribute: () => null,
            querySelector: (s) => (s.includes('overlayTitle') ? { textContent: 'Sinta' } : null),
            querySelectorAll: () => [],
          }
        : null,
  };
  // Own mirrored camera without overlay text label MUST get own displayName ('Amru')
  const ownCam = {
    readyState: 4,
    videoWidth: 1280,
    videoHeight: 720,
    className: 'mirror',
    parentElement: null,
    srcObject: new FakeMediaStream([{
      id: 'local-cam-t',
      label: 'webcam',
      readyState: 'live',
      addEventListener: () => {},
      removeEventListener: () => {},
      getSettings: () => ({ deviceId: 'cam-id' }),
    }]),
    closest: () => null,
  };
  const mockWin = {
    webpackChunkdiscord_app: {
      push: (chunk) => {
        chunk[2]({
          c: {
            m1: {
              exports: {
                A: { getName: () => 'UserStore', getCurrentUser: () => ({ id: 'u1', username: 'amrudzr', globalName: 'Amru' }), getUser: (id) => (id === 'u2' ? { id: 'u2', globalName: 'Sinta' } : null) },
                B: { getName: () => 'SelectedChannelStore', getVoiceChannelId: () => 'dm-1', getChannelId: () => 'dm-1' },
                C: { getName: () => 'ChannelStore', getChannel: () => ({ id: 'dm-1', type: 1, recipients: ['u1', 'u2'] }), getDMFromUserId: () => null },
              },
            },
          },
        });
      },
      pop: () => {},
    },
    getComputedStyle: () => ({ transform: 'none' }),
  };
  const mockDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelectorAll: (sel) => {
      if (sel === 'video') return [ownCam, peerVideo];
      if (sel.includes('button[aria-label]')) return [{ isConnected: true, getAttribute: (n) => (n === 'aria-label' ? 'Disconnect' : null), closest: () => null }];
      return [];
    },
    querySelector: () => null,
  };
  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    MediaStream: FakeMediaStream,
    RTCPeerConnection: FakeRTCPeerConnection,
    Symbol, Date, Math, Object, Array, Number, Boolean, String, Set, WeakMap,
  });
  const token = 'own-cam-token';
  vm.runInContext(`(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify(token)}, false);`, ctx);

  const started = await mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'startVideo', { selectedIndex: 0 });
  assert.equal(started.count, 2);
  // Remote peer MUST be first (index 0) with peer's name ('Sinta')
  assert.equal(started.isOwn, false);
  assert.equal(started.label, 'Sinta');
  assert.equal(started.streams[1].isOwn, true);
  assert.equal(started.streams[1].label, 'Amru');

  const own = await mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'startVideo', { selectedIndex: 1, userSwitched: true });
  assert.equal(own.isOwn, true);
  assert.equal(own.label, 'Amru');
});

test('nested videoFrame inside outer tile_ and React Fiber participant resolves exact own vs peer user', async () => {
  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
    'utf8'
  );
  let seq = 0;
  class FakeMediaStream {
    constructor(tracks = []) {
      seq += 1;
      this.id = `fiber-ms-${seq}`;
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
      this.iceGatheringState = 'complete';
      this.localDescription = { type: 'offer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' };
    }
    addTrack() {
      return { getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} };
    }
    async createOffer() {
      return { type: 'offer', sdp: this.localDescription.sdp };
    }
    async setLocalDescription(d) {
      this.localDescription = d;
    }
    close() {}
  }

  function makeNestedVideo({ trackId, participantId, outerOverlayName }) {
    const outerTile = {
      className: 'tile_outer',
      getAttribute: () => null,
      querySelector: (s) => (s.includes('overlayTitle') && outerOverlayName ? { textContent: outerOverlayName } : null),
      querySelectorAll: () => [],
      __reactFiber$tile: { memoizedProps: { participant: { id: participantId } }, return: null },
    };
    const innerFrame = {
      className: 'videoFrame_inner',
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    return {
      readyState: 4,
      videoWidth: 1280,
      videoHeight: 720,
      className: '',
      parentElement: null,
      srcObject: new FakeMediaStream([{
        id: trackId,
        label: trackId,
        readyState: 'live',
        addEventListener: () => {},
        removeEventListener: () => {},
        getSettings: () => ({}),
      }]),
      closest: (sel) => {
        if (sel.includes('[class*="tile_"]')) return outerTile;
        if (sel.includes('[class*="videoFrame_"]')) return innerFrame;
        return null;
      },
    };
  }

  const peerVid = makeNestedVideo({
    trackId: 'peer-t',
    participantId: '222222222222222222',
    outerOverlayName: '',
  });
  const ownUnmirroredVid = makeNestedVideo({
    trackId: 'own-t',
    participantId: '111111111111111111',
    outerOverlayName: '',
  });

  const mockWin = {
    webpackChunkdiscord_app: {
      push: (chunk) => {
        chunk[2]({
          c: {
            m1: {
              exports: {
                A: {
                  getName: () => 'UserStore',
                  getCurrentUser: () => ({ id: '111111111111111111', username: 'amrudzr', globalName: 'Amru' }),
                  getUser: (id) => (id === '222222222222222222' ? { id, globalName: 'Sinta' } : null),
                },
                B: { getName: () => 'SelectedChannelStore', getVoiceChannelId: () => 'dm-1', getChannelId: () => 'dm-1' },
                C: { getName: () => 'ChannelStore', getChannel: () => ({ id: 'dm-1', type: 1, recipients: ['111111111111111111', '222222222222222222'] }), getDMFromUserId: () => null },
              },
            },
          },
        });
      },
      pop: () => {},
    },
    getComputedStyle: () => ({ transform: 'none' }),
  };
  const mockDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelectorAll: (sel) => {
      if (sel === 'video') return [ownUnmirroredVid, peerVid];
      if (sel.includes('button[aria-label]')) return [{ isConnected: true, getAttribute: (n) => (n === 'aria-label' ? 'Disconnect' : null), closest: () => null }];
      return [];
    },
    querySelector: () => null,
  };
  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    MediaStream: FakeMediaStream,
    RTCPeerConnection: FakeRTCPeerConnection,
    Symbol, Date, Math, Object, Array, Number, Boolean, String, Set, WeakMap,
  });
  const token = 'fiber-user-token';
  vm.runInContext(`(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify(token)}, false);`, ctx);

  const first = await mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'startVideo', { selectedIndex: 0 });
  assert.equal(first.isOwn, false);
  assert.equal(first.label, 'Sinta');

  const second = await mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'startVideo', { selectedIndex: 1, userSwitched: true });
  assert.equal(second.isOwn, true);
  assert.equal(second.label, 'Amru');
});

test('peer nickname (RelationshipStore / GuildMemberStore) takes priority over username and globalName', async () => {
  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
    'utf8'
  );
  let friendNick = 'Sinta Bestie';
  let guildNick = '';
  const listeners = new Set();

  const mockWin = {
    webpackChunkdiscord_app: {
      push: (chunk) => {
        chunk[2]({
          c: {
            m1: {
              exports: {
                A: {
                  getName: () => 'UserStore',
                  getCurrentUser: () => ({ id: '111111111111111111', username: 'amrudzr', globalName: 'Amru' }),
                  getUser: (id) => (id === '222222222222222222' ? { id, username: 'sinta_real', globalName: 'Sinta Global' } : null),
                },
                B: { getName: () => 'SelectedChannelStore', getVoiceChannelId: () => 'dm-1', getChannelId: () => 'dm-1' },
                C: {
                  getName: () => 'ChannelStore',
                  getChannel: (id) =>
                    id === 'dm-1'
                      ? { id: 'dm-1', type: 1, recipients: ['111111111111111111', '222222222222222222'] }
                      : null,
                  getDMFromUserId: () => null,
                },
                D: {
                  getName: () => 'RelationshipStore',
                  getNickname: (id) => (id === '222222222222222222' ? friendNick : ''),
                  isFriend: () => true,
                  addChangeListener: (fn) => listeners.add(fn),
                  removeChangeListener: (fn) => listeners.delete(fn),
                },
                E: {
                  getName: () => 'GuildMemberStore',
                  getNick: (_gid, id) => (id === '222222222222222222' ? guildNick : ''),
                  getMember: () => null,
                  addChangeListener: (fn) => listeners.add(fn),
                  removeChangeListener: (fn) => listeners.delete(fn),
                },
              },
            },
          },
        });
      },
      pop: () => {},
    },
    getComputedStyle: () => ({ transform: 'none' }),
  };

  const mockDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelectorAll: (sel) => {
      if (sel.includes('button[aria-label]')) {
        return [{ isConnected: true, getAttribute: (n) => (n === 'aria-label' ? 'Disconnect' : null), closest: () => null }];
      }
      return [];
    },
    querySelector: () => null,
  };

  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    MediaStream: class {},
    Symbol, Date, Math, Object, Array, Number, Boolean, String, Set, WeakMap,
  });
  const token = 'nick-priority-token';
  vm.runInContext(`(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify(token)}, false);`, ctx);

  // 1) Friend nickname wins over globalName and username
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState').channelName, 'Sinta Bestie');

  // 2) When friend nickname is removed, falls back to globalName/username
  friendNick = '';
  for (const fn of listeners) fn();
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState').channelName, 'Sinta Global');
});

test('Settings drawer redesign meets Discord-native layout, resize-handle clearance, a11y, and switch state invariants', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'miniplayer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'miniplayer', 'styles.css'), 'utf8');
  const renderer = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'miniplayer', 'renderer.js'), 'utf8');
  const { DEFAULT_SHORTCUTS } = require('../src/main/config');

  // HTML structure: clean grouped settings card, labeled opacity range, accessible switch, unified English copy
  assert.equal(html.includes('surface-card settings-card'), true);
  assert.equal(html.includes('surface-card more-card'), true);
  assert.equal(html.includes('btnSoundboard'), false);
  assert.equal(html.includes('drawer-action-btn'), false);
  assert.equal(html.includes('for="opacitySlider"'), true);
  assert.equal(html.includes('role="switch"'), true);
  assert.equal(html.includes('aria-labelledby="pinLabel"'), true);
  assert.equal(html.includes('All Desktops'), true);
  assert.equal(html.includes('All Desk<'), false);
  assert.equal(html.includes('klik untuk ubah'), false);

  // CSS invariants: bottom clearance > resize handle footprint, custom range slider, native green switch, recessed keycap, focus-visible & reduced motion
  const drawerMatch = css.match(/\.settings-drawer\s*\{[^}]*\}/);
  assert.ok(drawerMatch, '.settings-drawer rule must exist');
  const pbMatch = drawerMatch[0].match(/padding-bottom:\s*(\d+)px/);
  assert.ok(pbMatch && Number(pbMatch[1]) >= 12, 'settings-drawer must have >= 12px bottom padding to clear resize-handle');
  assert.equal(css.includes('#opacitySlider::-webkit-slider-thumb'), true);
  assert.equal(css.includes('var(--slider-pct'), true);
  assert.equal(css.includes('.switch-btn.active'), true);
  assert.equal(css.includes('background: #23a55a;'), true);
  assert.equal(css.includes('.shortcut-divider'), true);
  assert.equal(css.includes('.shortcut-key-btn'), true);
  assert.equal(css.includes(':focus-visible'), true);
  assert.equal(css.includes('@media (prefers-reduced-motion: reduce)'), true);

  // Renderer invariants: never overwrite switch-thumb via setText(btnPin, ...), cover all shortcuts, arrow normalization safe on PageUp/Right
  assert.equal(/setText\(\s*btnPin\b/.test(renderer), false, 'must not overwrite switch thumb child via setText(btnPin, ...)');
  assert.equal(renderer.includes("setAttr(btnPin, 'aria-checked'"), true);
  assert.equal(renderer.includes('syncOpacitySliderVisual('), true);
  assert.equal(renderer.includes("'Press keys…'"), true);
  assert.equal(renderer.includes('Tekan tombol'), false);

  for (const key of Object.keys(DEFAULT_SHORTCUTS)) {
    assert.equal(renderer.includes(`'${key}'`), true, `Shortcut key ${key} missing from renderer SHORTCUT_LABELS`);
  }

  // Extract formatAcceleratorForDisplay and verify arrow formatting edge cases
  const fnMatch = renderer.match(/function formatAcceleratorForDisplay\(accel\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, 'formatAcceleratorForDisplay helper must exist');
  const fmt = vm.runInNewContext(`(${fnMatch[0]})`);
  assert.equal(fmt('CommandOrControl+Alt+Right'), 'Ctrl+Alt+→');
  assert.equal(fmt('CommandOrControl+Alt+ArrowLeft'), 'Ctrl+Alt+←');
  assert.equal(fmt('CommandOrControl+Shift+PageUp'), 'Ctrl+Shift+PageUp');
});

test('Incoming Call: IPC contract, EN/ID DOM detection & actions, UI elements, and auto-show/hide lifecycle', async () => {
  const { isAllowedAction, isBridgeAction } = require('../src/shared/ipc-contract');
  for (const act of ['accept-call', 'accept-call-video', 'decline-call']) {
    assert.equal(isAllowedAction(act), true, `Expected ${act} allowed`);
    assert.equal(isBridgeAction(act), true, `Expected ${act} bridge action`);
  }

  // UI markup invariants
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'miniplayer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'miniplayer', 'styles.css'), 'utf8');
  assert.equal(html.includes('id="incomingControlsRow"'), true);
  assert.equal(html.includes('id="btnAcceptCall"'), true);
  assert.equal(html.includes('id="btnAcceptCallVideo"'), true);
  assert.equal(html.includes('id="btnDeclineCall"'), true);
  assert.equal(html.includes('id="incomingDot"'), true);
  assert.equal(css.includes('.action-btn.accept-solid'), true);

  // Bridge EN & ID incoming call detection + button click actions
  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js'),
    'utf8'
  );
  const clicks = [];
  let activeIncomingNode = {
    querySelectorAll: (sel) => {
      if (sel.includes('button')) {
        return [
          { getAttribute: (n) => (n === 'aria-label' ? 'Join Call' : null), click: () => clicks.push('accept') },
          { getAttribute: (n) => (n === 'aria-label' ? 'Join with Video' : null), click: () => clicks.push('accept-video') },
          { getAttribute: (n) => (n === 'aria-label' ? 'Decline' : null), click: () => clicks.push('decline') },
        ];
      }
      return [{ textContent: 'Incoming Call' }, { textContent: 'Sinta' }];
    },
    querySelector: () => null,
    getAttribute: () => null,
  };

  let activeSidebarDmLink = null;
  let activeCallContainer = null;
  const mockWin = { getComputedStyle: () => ({ transform: 'none' }) };
  const mockDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelectorAll: (sel) => (sel.includes('callContainer') && activeCallContainer ? [activeCallContainer] : []),
    querySelector: (sel) => {
      if (sel.includes('incomingCall')) return activeIncomingNode;
      if (sel.includes('callContainer')) return activeCallContainer;
      if (sel.includes('Ongoing Call')) return activeSidebarDmLink;
      return null;
    },
  };

  const scheduledTimers = [];
  const fakeSetTimeout = (fn) => {
    scheduledTimers.push(fn);
    return scheduledTimers.length;
  };

  const ctx = vm.createContext({
    window: mockWin,
    document: mockDoc,
    setTimeout: fakeSetTimeout,
    MediaStream: class {},
    Symbol, Date, Math, Object, Array, Number, Boolean, String, Set, WeakMap,
  });
  const token = 'incoming-call-token';
  vm.runInContext(`(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify(token)}, false);`, ctx);

  const enState = mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState');
  assert.equal(enState.inCall, false);
  assert.equal(enState.incomingCall, true);
  assert.equal(enState.incomingCallerName, 'Sinta');
  assert.equal(enState.hasIncomingVideoButton, true);

  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'accept-call' }).ok, true);
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'accept-call-video' }).ok, true);
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'decline-call' }).ok, true);
  assert.deepEqual(clicks, ['accept', 'accept-video', 'decline']);

  // Indonesian incoming call without video button
  activeIncomingNode = {
    querySelectorAll: (sel) => {
      if (sel.includes('button')) {
        return [
          { getAttribute: (n) => (n === 'aria-label' ? 'Gabung Panggilan' : null), click: () => clicks.push('id-accept') },
          { getAttribute: (n) => (n === 'aria-label' ? 'Tolak' : null), click: () => clicks.push('id-decline') },
        ];
      }
      return [{ textContent: 'Budi' }];
    },
    querySelector: () => null,
    getAttribute: () => null,
  };
  const idState = mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState');
  assert.equal(idState.incomingCall, true);
  assert.equal(idState.incomingCallerName, 'Budi');
  assert.equal(idState.hasIncomingVideoButton, false);

  // Non-ringing ongoing DM call with TEXT-ONLY buttons (no aria-label, e.g. <button>Join Voice</button>)
  // + spoofed chat message button (must be ignored)
  activeCallContainer = {
    querySelectorAll: (sel) => {
      if (sel.includes('button')) {
        return [
          {
            getAttribute: () => null,
            textContent: 'Join Voice',
            closest: (s) => (s.includes('chat-messages') ? {} : null),
            click: () => clicks.push('chat-spoof'),
          },
          {
            getAttribute: () => null,
            textContent: 'Join Voice',
            closest: () => null,
            click: () => clicks.push('wait-join'),
          },
          {
            getAttribute: () => null,
            textContent: 'Join with Video',
            closest: () => null,
            click: () => clicks.push('wait-video'),
          },
        ];
      }
      return [{ textContent: 'Sinta' }];
    },
    querySelector: () => null,
    getAttribute: () => null,
  };
  activeIncomingNode = null;
  const waitingState = mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState');
  assert.equal(waitingState.incomingCall, true);
  assert.equal(waitingState.incomingCallerName, 'Sinta');
  assert.equal(waitingState.hasIncomingVideoButton, true);
  assert.equal(waitingState.hasIncomingDeclineButton, false);
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'accept-call' }).ok, true);
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'decline-call' }).ok, false);
  assert.equal(clicks.includes('wait-join'), true);
  assert.equal(clicks.includes('chat-spoof'), false);

  // Non-ringing ongoing DM call while user is viewing Friends / another channel (sidebar Ongoing Call link)
  activeCallContainer = null;
  activeSidebarDmLink = {
    getAttribute: (n) =>
      n === 'aria-label' ? 'Sayangku💖 (direct message), Ongoing Call, Pinned, Online' : null,
    textContent: 'Sayangku💖 In a callIn a call',
    click: () => {
      clicks.push('open-dm');
      // Navigating to DM mounts callContainer with Join Voice button
      activeCallContainer = {
        querySelectorAll: (sel) =>
          sel.includes('button')
            ? [{ getAttribute: () => null, textContent: 'Join Voice', closest: () => null, click: () => clicks.push('nav-join') }]
            : [{ textContent: 'Sayangku💖' }],
        querySelector: () => null,
        getAttribute: () => null,
      };
    },
  };
  const sidebarState = mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState');
  assert.equal(sidebarState.incomingCall, true);
  assert.equal(sidebarState.incomingCallerName, 'Sayangku💖');
  assert.equal(sidebarState.hasIncomingDeclineButton, false);
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'accept-call' }).ok, true);
  while (scheduledTimers.length > 0) {
    scheduledTimers.shift()();
  }
  assert.equal(clicks.includes('open-dm'), true);
  assert.equal(clicks.includes('nav-join'), true);

  // Plain "Start Voice Call" / "Start Video Call" header buttons must NOT trigger incomingCall
  activeSidebarDmLink = null;
  activeIncomingNode = null;
  activeCallContainer = {
    querySelectorAll: (sel) =>
      sel.includes('button')
        ? [
            { getAttribute: () => 'Start Voice Call', textContent: '', closest: () => null, click: () => {} },
            { getAttribute: () => 'Start Video Call', textContent: '', closest: () => null, click: () => {} },
          ]
        : [{ textContent: 'Sayangku' }],
    querySelector: () => null,
    getAttribute: () => null,
  };
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState').incomingCall, false);

  // Incoming popup with "Accept" label (without Decline) must still match and click
  activeCallContainer = null;
  activeIncomingNode = {
    querySelectorAll: (sel) =>
      sel.includes('button')
        ? [{ getAttribute: () => 'Accept', textContent: '', closest: () => null, click: () => clicks.push('direct-accept') }]
        : [{ textContent: 'Rina' }],
    querySelector: () => null,
    getAttribute: () => null,
  };
  const acceptState = mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState');
  assert.equal(acceptState.incomingCall, true);
  assert.equal(acceptState.incomingCallerName, 'Rina');
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'accept-call' }).ok, true);
  assert.equal(clicks.includes('direct-accept'), true);

  // Plain "Join" text button inside callContainer (non-ringing ongoing DM call)
  activeIncomingNode = null;
  activeCallContainer = {
    querySelectorAll: (sel) =>
      sel.includes('button')
        ? [{ getAttribute: () => null, textContent: 'Join', closest: () => null, click: () => clicks.push('plain-join') }]
        : [{ textContent: 'Sinta' }],
    querySelector: () => null,
    getAttribute: () => null,
  };
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState').incomingCall, true);
  assert.equal(mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'action', { action: 'accept-call' }).ok, true);
  assert.equal(clicks.includes('plain-join'), true);

  // Incoming/ongoing call ended -> idle
  activeSidebarDmLink = null;
  activeCallContainer = null;
  const idleState = mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, 'getState');
  assert.equal(idleState.incomingCall, false);
  assert.equal(idleState.incomingCallerName, '');

  // PERF: cachedIncomingMatch O(1) click + MutationObserver instant join/camera + teardown cleanup
  const perfClicks = [];
  let obsCount = 0;
  let disconnectCount = 0;
  const activeObs = new Set();
  class MockObserver {
    constructor(cb) { this._cb = cb; }
    observe() { obsCount += 1; activeObs.add(this); }
    disconnect() { disconnectCount += 1; activeObs.delete(this); }
  }
  const fireMut = () => { for (const o of Array.from(activeObs)) o._cb([]); };

  let fakeT = 5000;
  const perfTimers = [];
  const pSetTimeout = (fn, ms = 0) => {
    const h = { at: fakeT + ms, fn };
    perfTimers.push(h);
    perfTimers.sort((a, b) => a.at - b.at);
    return h;
  };
  const pClearTimeout = (h) => {
    const idx = perfTimers.indexOf(h);
    if (idx >= 0) perfTimers.splice(idx, 1);
  };
  const pAdvance = (ms) => {
    const end = fakeT + ms;
    while (perfTimers.length && perfTimers[0].at <= end) {
      const next = perfTimers.shift();
      fakeT = next.at;
      next.fn();
    }
    fakeT = end;
  };

  let pMounted = false;
  let pInCall = false;
  let pCamMounted = false;
  let pDocQueries = 0;
  const pDisconnectBtn = {
    isConnected: true,
    getAttribute: (n) => (n === 'aria-label' ? 'Disconnect' : null),
    textContent: '',
    closest: () => null,
    click: () => {},
  };
  const pCamBtn = {
    isConnected: true,
    getAttribute: (n) => (n === 'aria-label' ? 'Turn On Camera' : null),
    textContent: '',
    closest: () => null,
    click: () => perfClicks.push(`cam@${fakeT}`),
  };
  const pJoinBtn = {
    isConnected: true,
    getAttribute: () => null,
    textContent: 'Join Voice',
    closest: () => null,
    click: () => {
      perfClicks.push(`join@${fakeT}`);
      pInCall = true;
      pSetTimeout(() => { pCamMounted = true; fireMut(); }, 40);
    },
  };
  let preClickDocQueries = -1;
  const pDmLink = {
    isConnected: true,
    getAttribute: (n) => (n === 'aria-label' ? 'Rina (direct message), Ongoing Call' : null),
    textContent: 'Rina In a call',
    click: () => {
      preClickDocQueries = pDocQueries;
      perfClicks.push(`dm@${fakeT}`);
      pSetTimeout(() => { pMounted = true; fireMut(); }, 10);
    },
  };
  const pCallBox = {
    isConnected: true,
    querySelectorAll: (sel) => (sel.includes('button') ? (pMounted ? [pJoinBtn] : []) : [{ textContent: 'Rina' }]),
    querySelector: () => null,
    getAttribute: () => null,
  };
  const pWin = { getComputedStyle: () => ({ transform: 'none' }) };
  const pDoc = {
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelector: (sel) => {
      pDocQueries += 1;
      if (pMounted && sel.includes('callContainer')) return pCallBox;
      if (sel.includes('Ongoing Call')) return pDmLink;
      return null;
    },
    querySelectorAll: (sel) => {
      pDocQueries += 1;
      if (sel.includes('button[aria-label]')) {
        const list = [];
        if (pInCall) list.push(pDisconnectBtn);
        if (pCamMounted) list.push(pCamBtn);
        return list;
      }
      if (sel.includes('callContainer') && pMounted) return [pCallBox];
      return [];
    },
  };
  const pCtx = vm.createContext({
    window: pWin,
    document: pDoc,
    MutationObserver: MockObserver,
    setTimeout: pSetTimeout,
    clearTimeout: pClearTimeout,
    MediaStream: class {},
    Symbol, Date, Math, Object, Array, Number, Boolean, String, Set, WeakMap,
  });
  vm.runInContext(`(function(__DMP_TOKEN__, __DMP_REPLACE__){${bridgeSrc}\n})(${JSON.stringify('perf-join-tok')}, false);`, pCtx);
  const pDispatch = (m, p) => pWin.__DISCORD_MINIPLAYER_DISPATCH__('perf-join-tok', m, p);
  assert.equal(pDispatch('getState').incomingCall, true);

  // Cache hit: 0 document queries before clicking the cached DM link
  pDocQueries = 0;
  const actRes = pDispatch('action', { action: 'accept-call-video' });
  assert.equal(actRes.ok, true);
  assert.equal(preClickDocQueries, 0);
  // Advance past DM mount & Join click, verify getState() reports inCall BEFORE camera button mounts
  // and does NOT cancel the camera-enable MutationObserver!
  pAdvance(30);
  assert.equal(perfClicks.some((c) => c.startsWith('dm@')), true);
  assert.equal(perfClicks.some((c) => c.startsWith('join@')), true);
  assert.equal(pDispatch('getState').inCall, true);
  assert.equal(activeObs.size, 1);
  pAdvance(60);
  assert.equal(perfClicks.some((c) => c.startsWith('cam@')), true);
  assert.equal(obsCount >= 1, true);
  assert.equal(disconnectCount >= 1, true);
  assert.equal(activeObs.size, 0);
  pDispatch('teardown');
  assert.equal(activeObs.size, 0);

  // MiniplayerWindowController auto-show (inactive) & auto-hide/destroy lifecycle
  const origLoad = Module._load;
  const winPath = require.resolve('../src/main/miniplayer-window');
  const pinPath = require.resolve('../src/main/win-desktop-pin');
  const savedWin = require.cache[winPath];
  const savedPin = require.cache[pinPath];

  let showInactiveCalls = 0;
  let hideCalls = 0;
  class FakeMiniWin extends EventEmitter {
    constructor(opts) {
      super();
      this._visible = false;
      this._bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.webContents = { send: () => {}, on: () => {}, setWindowOpenHandler: () => {}, setBackgroundThrottling: () => {} };
    }
    isDestroyed() { return false; }
    isVisible() { return this._visible; }
    getPosition() { return [this._bounds.x, this._bounds.y]; }
    getBounds() { return { ...this._bounds }; }
    setBounds(b) { this._bounds = { ...b }; }
    setMinimumSize() {}
    setMaximumSize() {}
    setAlwaysOnTop() {}
    setOpacity() {}
    setVisibleOnAllWorkspaces() {}
    loadFile() {}
    showInactive() { showInactiveCalls += 1; this._visible = true; this.emit('show'); }
    hide() { hideCalls += 1; this._visible = false; this.emit('hide'); }
    destroy() { this._visible = false; this.emit('closed'); }
  }
  const fakeScreen = new EventEmitter();
  fakeScreen.getAllDisplays = () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  fakeScreen.getPrimaryDisplay = () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } });

  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') return { BrowserWindow: FakeMiniWin, screen: fakeScreen };
    return origLoad.call(this, request, parent, isMain);
  };
  delete require.cache[winPath];
  require.cache[pinPath] = {
    id: pinPath,
    filename: pinPath,
    loaded: true,
    exports: { setWindowPinnedAllDesktops: async () => ({ ok: true }) },
  };

  const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-incoming-appdata-'));
  const prevAppData = process.env.APPDATA;
  process.env.APPDATA = tmpAppData;
  try {
    const { MiniplayerWindowController } = require('../src/main/miniplayer-window');
    const mp = new MiniplayerWindowController();
    mp.updateCallState({ inCall: false, incomingCall: true, incomingCallerName: 'Sinta', hasIncomingVideoButton: true });
    assert.equal(showInactiveCalls, 1);
    assert.equal(mp.isVisible(), true);

    // Declined / caller hung up -> hide & schedule idle destroy
    mp.updateCallState({ inCall: false, incomingCall: false, incomingCallerName: '', hasIncomingVideoButton: false });
    assert.equal(hideCalls, 1);
    assert.equal(mp.isVisible(), false);
    assert.equal(Boolean(mp.destroyTimer), true);
    mp.destroy();
  } finally {
    if (prevAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = prevAppData;
    fs.rmSync(tmpAppData, { recursive: true, force: true });
    Module._load = origLoad;
    if (savedWin) require.cache[winPath] = savedWin;
    else delete require.cache[winPath];
    if (savedPin) require.cache[pinPath] = savedPin;
    else delete require.cache[pinPath];
  }
});
