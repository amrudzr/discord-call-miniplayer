'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');

const BRIDGE_PATH = path.resolve(__dirname, '..', 'src', 'renderer', 'discord-bridge.js');
const BRIDGE_SRC = fs.readFileSync(BRIDGE_PATH, 'utf8');

function createMockEnv({
  inCall = false,
  buttonCount = 1500,
  videoCount = 4,
  withStores = true,
  isScreenShareFlags = [],
  includeUserLabels = true,
} = {}) {
  let fakeNow = 1_700_000_000_000;
  let qsaCalls = 0;
  let qsaElementsVisited = 0;
  let scopedQsaCalls = 0;
  let computedStyleCalls = 0;
  let streamSeq = 0;
  const senderRecords = [];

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
      this.localDescription = { type: 'offer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nc=IN IP4 0.0.0.0\r\n' };
      this._senders = [];
    }
    addTrack(track, stream) {
      const record = {
        track,
        streamId: stream ? stream.id : '',
        params: {
          degradationPreference: 'balanced',
          encodings: [{ active: true, maxBitrate: undefined, maxFramerate: undefined, scaleResolutionDownBy: 1 }],
        },
        setParametersCalls: 0,
      };
      senderRecords.push(record);
      this._senders.push(record);
      return {
        track,
        getParameters: () => JSON.parse(JSON.stringify(record.params)),
        setParameters: async (next) => {
          record.params = JSON.parse(JSON.stringify(next));
          record.setParametersCalls += 1;
        },
      };
    }
    getSenders() {
      return this._senders.map((r) => ({
        track: r.track,
        getParameters: () => JSON.parse(JSON.stringify(r.params)),
        setParameters: async (next) => {
          r.params = JSON.parse(JSON.stringify(next));
          r.setParametersCalls += 1;
        },
      }));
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

  const buttons = [];
  for (let i = 0; i < buttonCount; i += 1) {
    buttons.push({
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? `Toolbar Action ${i}` : null),
      closest: () => null,
      click: () => {},
    });
  }

  const voicePanelButtons = [];
  if (inCall) {
    const disconnectBtn = {
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? 'Disconnect' : null),
      closest: (sel) => (sel && (sel.includes('connection_') || sel.includes('panels_') || sel.includes('section')) ? voicePanel : null),
      click: () => {},
    };
    const muteBtn = {
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? 'Mute' : null),
      closest: () => voicePanel,
      click: () => {},
    };
    const deafenBtn = {
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? 'Deafen' : null),
      closest: () => voicePanel,
      click: () => {},
    };
    const camBtn = {
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? 'Turn On Camera' : null),
      closest: () => voicePanel,
      click: () => {},
    };
    const shareBtn = {
      isConnected: true,
      getAttribute: (name) => (name === 'aria-label' ? 'Share Your Screen' : null),
      closest: () => voicePanel,
      click: () => {},
    };
    voicePanelButtons.push(disconnectBtn, muteBtn, deafenBtn, camBtn, shareBtn);
    buttons.push(...voicePanelButtons);
  }

  const voicePanel = {
    querySelectorAll: (sel) => {
      scopedQsaCalls += 1;
      if (sel && sel.includes('button[aria-label]')) {
        qsaElementsVisited += voicePanelButtons.length;
        return voicePanelButtons;
      }
      return [];
    },
    querySelector: (sel) => {
      if (sel && sel.includes('clickablePing')) {
        return {
          isConnected: true,
          __reactFiber$bench: {
            memoizedProps: {},
            return: { memoizedProps: { quality: 'fine', text: '28 ms' }, return: null },
          },
        };
      }
      return null;
    },
    parentElement: null,
  };

  const videos = [];
  for (let i = 0; i < videoCount; i += 1) {
    const isScreen = Boolean(isScreenShareFlags[i]);
    const width = isScreen ? 1920 : 1280;
    const height = isScreen ? 1080 : 720;
    const labelText = includeUserLabels ? (isScreen ? `User${i} Screen` : `User${i}`) : '';
    const tile = {
      className: isScreen ? 'tile_abc screenShare_xyz' : 'tile_abc',
      getAttribute: (name) => (name === 'aria-label' ? (isScreen ? `${labelText} live stream` : labelText) : null),
      querySelector: (sel) => (sel.includes('overlayTitle') && labelText ? { textContent: labelText } : null),
      querySelectorAll: () => [],
    };
    const track = {
      id: `track-${i}`,
      label: `remote-uuid-${i}`,
      readyState: 'live',
      addEventListener: () => {},
      removeEventListener: () => {},
      getSettings: () => ({}),
    };
    videos.push({
      readyState: 4,
      videoWidth: width,
      videoHeight: height,
      className: 'video_abc',
      parentElement: { className: 'wrap_abc', parentElement: null },
      srcObject: new FakeMediaStream([track]),
      closest: (sel) => {
        if (sel.includes('[role="dialog"]')) return null;
        if (sel.includes('[class*="tile_"]')) return tile;
        return null;
      },
    });
  }

  let currentVoiceChannelId = inCall ? 'vc-100' : null;
  let selfMuted = false;
  let selfDeaf = false;
  let changeListeners = new Set();

  const mockStores = {
    A: {
      getName: () => 'RTCConnectionStore',
      getLastPing: () => 28,
      getAveragePing: () => 30,
    },
    B: {
      getName: () => 'UserStore',
      getCurrentUser: () => ({ id: 'me', username: 'amru', globalName: 'Amru' }),
      getUser: (id) => ({ id, username: `peer_${id}`, globalName: `Peer ${id}` }),
    },
    C: {
      getName: () => 'ApplicationStreamingStore',
      getCurrentUserActiveStream: () => null,
      getActiveStreamForUser: () => null,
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
      getChannel: (id) => (id === 'vc-100' ? { id: 'vc-100', type: 2, name: 'Voice Room' } : null),
      getDMFromUserId: () => null,
    },
    F: {
      getName: () => 'MediaEngineStore',
      isSelfMute: () => selfMuted,
      isSelfDeaf: () => selfDeaf,
      isVideoEnabled: () => false,
      addChangeListener: (fn) => changeListeners.add(fn),
      removeChangeListener: (fn) => changeListeners.delete(fn),
    },
  };

  const mockWin = {
    webpackChunkdiscord_app: withStores
      ? {
          push: (chunk) => {
            chunk[2]({ c: { m1: { exports: mockStores } } });
          },
          pop: () => {},
        }
      : undefined,
    getComputedStyle: () => {
      computedStyleCalls += 1;
      return { transform: 'none' };
    },
  };

  const mockDoc = {
    body: {
      querySelectorAll: () => [],
      querySelector: () => null,
    },
    querySelectorAll: (sel) => {
      qsaCalls += 1;
      if (sel === 'video') {
        qsaElementsVisited += videos.length;
        return videos;
      }
      if (sel.includes('button[aria-label]')) {
        qsaElementsVisited += buttons.length;
        return buttons;
      }
      if (sel.includes('panels_') || sel.includes('connection_')) {
        return inCall ? [voicePanel] : [];
      }
      return [];
    },
    querySelector: (sel) => {
      if (sel && sel.includes('clickablePing')) return voicePanel.querySelector(sel);
      return null;
    },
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

  const token = 'bench-token';
  vm.runInContext(
    `(function(__DMP_TOKEN__, __DMP_REPLACE__){${BRIDGE_SRC}\n})(${JSON.stringify(token)}, false);`,
    ctx
  );

  return {
    dispatch: (method, payload) => mockWin.__DISCORD_MINIPLAYER_DISPATCH__(token, method, payload),
    advanceMs: (ms) => {
      fakeNow += ms;
    },
    toggleMute: () => {
      selfMuted = !selfMuted;
      for (const fn of changeListeners) fn();
    },
    getMetrics: () => ({
      qsaCalls,
      scopedQsaCalls,
      qsaElementsVisited,
      computedStyleCalls,
      senderRecords,
    }),
    resetMetrics: () => {
      qsaCalls = 0;
      scopedQsaCalls = 0;
      qsaElementsVisited = 0;
      computedStyleCalls = 0;
    },
  };
}

function benchIdle({ withStores }) {
  const env = createMockEnv({ inCall: false, buttonCount: 1500, videoCount: 0, withStores });
  env.dispatch('getState'); // warmup
  env.resetMetrics();

  let lastSeq = null;
  let totalBytes = 0;
  const start = performance.now();
  const polls = 200;
  for (let i = 0; i < polls; i += 1) {
    env.advanceMs(2000);
    const res = env.dispatch('getState', lastSeq !== null ? { sinceSeq: lastSeq } : null);
    if (res && Number.isInteger(res.seq)) lastSeq = res.seq;
    totalBytes += Buffer.byteLength(JSON.stringify(res), 'utf8');
  }
  const elapsedMs = performance.now() - start;
  return {
    scenario: withStores ? 'idle_with_stores_200_polls' : 'idle_dom_fallback_200_polls',
    elapsedMs: Number(elapsedMs.toFixed(2)),
    ...omitSenderRecords(env.getMetrics()),
    ipcBytesTotal: totalBytes,
  };
}

function benchInCallPolling() {
  const env = createMockEnv({
    inCall: true,
    buttonCount: 300,
    videoCount: 4,
    withStores: true,
    isScreenShareFlags: [true, false, false, false],
  });
  let res0 = env.dispatch('getState'); // warmup
  let lastSeq = res0 && Number.isInteger(res0.seq) ? res0.seq : null;
  env.resetMetrics();

  let totalBytes = 0;
  const start = performance.now();
  const polls = 200;
  for (let i = 0; i < polls; i += 1) {
    env.advanceMs(650);
    if (i > 0 && i % 40 === 0) env.toggleMute();
    const res = env.dispatch('getState', lastSeq !== null ? { sinceSeq: lastSeq } : null);
    if (res && Number.isInteger(res.seq)) lastSeq = res.seq;
    totalBytes += Buffer.byteLength(JSON.stringify(res), 'utf8');
  }
  const elapsedMs = performance.now() - start;
  return {
    scenario: 'incall_4_videos_200_polls',
    elapsedMs: Number(elapsedMs.toFixed(2)),
    ...omitSenderRecords(env.getMetrics()),
    ipcBytesTotal: totalBytes,
  };
}

async function benchWebRtcBudget({ label, targetWidth, targetHeight, selectedIndex = 0, isScreenShareFlags }) {
  const env = createMockEnv({
    inCall: true,
    buttonCount: 200,
    videoCount: isScreenShareFlags.length,
    withStores: true,
    isScreenShareFlags,
  });

  const started = await env.dispatch('startVideo', {
    selectedIndex,
    userSwitched: true,
    targetWidth,
    targetHeight,
  });
  // Keep only the latest connection's senders (size === count)
  const records = env.getMetrics().senderRecords.slice(-(started.count || 0));
  let activeSenders = 0;
  let totalMaxBitrateMbps = 0;
  let totalPixelsPerSecMpx = 0;

  for (const r of records) {
    const enc = (r.params && r.params.encodings && r.params.encodings[0]) || {};
    const isActive = enc.active !== false;
    if (!isActive) continue;
    activeSenders += 1;
    const bitrate = Number.isFinite(enc.maxBitrate) ? enc.maxBitrate : 10_000_000;
    const fps = Number.isFinite(enc.maxFramerate) ? enc.maxFramerate : 60;
    const scale = Number.isFinite(enc.scaleResolutionDownBy) && enc.scaleResolutionDownBy > 0
      ? enc.scaleResolutionDownBy
      : 1;
    totalMaxBitrateMbps += bitrate / 1_000_000;
    const isScr = Boolean(isScreenShareFlags[records.indexOf(r)]);
    const srcW = isScr ? 1920 : 1280;
    const srcH = isScr ? 1080 : 720;
    totalPixelsPerSecMpx += ((srcW / scale) * (srcH / scale) * fps) / 1_000_000;
  }

  return {
    scenario: label,
    streamsCount: records.length,
    activeSenders,
    totalMaxBitrateMbps: Number(totalMaxBitrateMbps.toFixed(2)),
    totalPixelsPerSecMpx: Number(totalPixelsPerSecMpx.toFixed(2)),
    activeScale: records[selectedIndex]?.params?.encodings?.[0]?.scaleResolutionDownBy ?? 1,
    activeFps: records[selectedIndex]?.params?.encodings?.[0]?.maxFramerate ?? 60,
  };
}

function omitSenderRecords(metrics) {
  const { senderRecords: _ignored, ...rest } = metrics;
  return rest;
}

async function benchPinHelper() {
  if (process.platform !== 'win32') {
    return { scenario: 'win_pin_helper', skipped: true };
  }
  const { execFileSync } = require('node:child_process');
  const pinScript = path.resolve(__dirname, '..', 'scripts', 'pin-window.ps1');
  const winDesktopPin = require('../src/main/win-desktop-pin');

  const out = { scenario: 'win_pin_helper' };
  const tPs = performance.now();
  try {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', pinScript, '-Hwnd', '0', '-Action', 'status'],
      { timeout: 10000, windowsHide: true }
    );
  } catch {
    // Expected NO_VIEW / error for hwnd 0
  }
  out.powershellColdMs = Number((performance.now() - tPs).toFixed(1));

  if (typeof winDesktopPin.ensureCompiledPinHelper === 'function') {
    const tCompile = performance.now();
    const helper = await winDesktopPin.ensureCompiledPinHelper();
    out.nativeEnsureMs = Number((performance.now() - tCompile).toFixed(1));
    out.nativeHelperAvailable = Boolean(helper);
    if (helper) {
      const tWarm = performance.now();
      try {
        execFileSync(helper, ['0', 'status'], { timeout: 5000, windowsHide: true });
      } catch {
        // ignore
      }
      out.nativeWarmExecMs = Number((performance.now() - tWarm).toFixed(1));
    }
  }
  return out;
}

async function main() {
  const includePin = process.argv.includes('--with-pin');
  const results = {
    timestamp: new Date().toISOString(),
    polling: [
      benchIdle({ withStores: true }),
      benchIdle({ withStores: false }),
      benchInCallPolling(),
    ],
    webrtc: [
      await benchWebRtcBudget({
        label: '4_streams_compact_cam_active_264x214',
        targetWidth: 264,
        targetHeight: 126,
        selectedIndex: 1, // 720p camera
        isScreenShareFlags: [true, false, false, false],
      }),
      await benchWebRtcBudget({
        label: '4_streams_compact_screen_active_264x214',
        targetWidth: 264,
        targetHeight: 126,
        selectedIndex: 0, // 1080p screen share
        isScreenShareFlags: [true, false, false, false],
      }),
      await benchWebRtcBudget({
        label: '4_streams_enlarged_cam_active_520x320',
        targetWidth: 520,
        targetHeight: 320,
        selectedIndex: 1, // 720p camera on enlarged miniplayer
        isScreenShareFlags: [true, false, false, false],
      }),
    ],
  };

  if (includePin) {
    results.pin = await benchPinHelper();
  }

  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
