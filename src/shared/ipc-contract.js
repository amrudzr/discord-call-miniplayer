'use strict';

const ALLOWED_ACTIONS = Object.freeze(
  new Set([
    'toggle-mute',
    'toggle-deafen',
    'toggle-camera',
    'toggle-screenshare',
    'disconnect',
    'focus-discord',
    'hide',
  ])
);

const BRIDGE_ACTIONS = Object.freeze(
  new Set([
    'toggle-mute',
    'toggle-deafen',
    'toggle-camera',
    'toggle-screenshare',
    'disconnect',
  ])
);

const MODIFIER_TOKENS = Object.freeze(
  new Set([
    'commandorcontrol',
    'cmdorctrl',
    'command',
    'cmd',
    'control',
    'ctrl',
    'alt',
    'option',
    'altgr',
    'shift',
    'super',
    'meta',
  ])
);

const SPECIAL_KEY_RE =
  /^(?:[A-Za-z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Tab|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Plus|Minus|Equal|Comma|Period|Slash|Backslash|BracketLeft|BracketRight|Semicolon|Quote|Backquote|num[0-9]|numadd|numsub|nummult|numdiv|numdec|[-=[\]\\;',./`])$/i;

const MAX_ACCELERATOR_LENGTH = 64;
const MAX_SDP_LENGTH = 65536;
const MAX_ICE_CANDIDATE_LENGTH = 2048;

const IPC_CHANNELS = Object.freeze({
  ACTION: 'miniplayer:action',
  DRAG_START: 'miniplayer:drag-start',
  DRAG_STOP: 'miniplayer:drag-stop',
  RESIZE_START: 'miniplayer:resize-start',
  RESIZE_STOP: 'miniplayer:resize-stop',
  RESIZE_RESET: 'miniplayer:resize-reset',
  SET_OPACITY: 'miniplayer:set-opacity',
  SET_SHOW_VIDEO: 'miniplayer:set-show-video',
  SWITCH_VIDEO: 'miniplayer:switch-video',
  SET_SETTINGS_OPEN: 'miniplayer:set-settings-open',
  SET_MORE_OPEN: 'miniplayer:set-more-open',
  UPDATE_SHORTCUT: 'miniplayer:update-shortcut',
  RESET_SHORTCUTS: 'miniplayer:reset-shortcuts',
  SET_PIN_ALL_DESKTOPS: 'miniplayer:set-pin-all-desktops',
  REQUEST_STATE: 'miniplayer:request-state',
  STATE: 'miniplayer:state',
  WEBRTC_OFFER: 'webrtc:offer',
  WEBRTC_ANSWER: 'webrtc:answer',
  WEBRTC_ICE: 'webrtc:ice',
  WEBRTC_STOP: 'webrtc:stop',
  WEBRTC_RESYNC: 'webrtc:resync',
});

function isAllowedAction(action) {
  return typeof action === 'string' && ALLOWED_ACTIONS.has(action);
}

function isBridgeAction(action) {
  return typeof action === 'string' && BRIDGE_ACTIONS.has(action);
}

function isValidAccelerator(accelerator) {
  if (typeof accelerator !== 'string') return false;
  const trimmed = accelerator.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ACCELERATOR_LENGTH) return false;
  if (!/^[\x21-\x7E]+$/.test(trimmed)) return false;

  const parts = trimmed.split('+');
  if (parts.length < 2 || parts.length > 5) return false;
  if (parts.some((p) => p.length === 0)) return false;

  let modifierCount = 0;
  let keyCount = 0;
  const seenModifiers = new Set();

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (MODIFIER_TOKENS.has(lower)) {
      const canonical =
        lower === 'commandorcontrol' || lower === 'cmdorctrl' || lower === 'command' || lower === 'cmd' || lower === 'control' || lower === 'ctrl'
          ? 'ctrl'
          : lower === 'option' || lower === 'altgr'
          ? 'alt'
          : lower === 'meta'
          ? 'super'
          : lower;
      if (seenModifiers.has(canonical)) return false;
      seenModifiers.add(canonical);
      modifierCount += 1;
    } else if (SPECIAL_KEY_RE.test(part)) {
      keyCount += 1;
    } else {
      return false;
    }
  }

  return modifierCount >= 1 && keyCount === 1 && !MODIFIER_TOKENS.has(parts[parts.length - 1].toLowerCase());
}

function isValidSessionId(sessionId) {
  return Number.isInteger(sessionId) && sessionId >= 1 && sessionId <= Number.MAX_SAFE_INTEGER;
}

function sanitizeSdpPayload(payload, expectedType) {
  if (!payload || typeof payload !== 'object') return null;
  const type = payload.type;
  if (expectedType) {
    if (type !== expectedType) return null;
  } else if (type !== 'offer' && type !== 'answer') {
    return null;
  }
  if (typeof payload.sdp !== 'string') return null;
  if (payload.sdp.length === 0 || payload.sdp.length > MAX_SDP_LENGTH) return null;

  const out = { type, sdp: payload.sdp };
  if (payload.sessionId !== undefined) {
    if (!isValidSessionId(payload.sessionId)) return null;
    out.sessionId = payload.sessionId;
  }
  return out;
}

function sanitizeIceCandidateObject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.candidate !== 'string' || raw.candidate.length > MAX_ICE_CANDIDATE_LENGTH) {
    return null;
  }
  const out = { candidate: raw.candidate };
  if (raw.sdpMid !== undefined && raw.sdpMid !== null) {
    if (typeof raw.sdpMid !== 'string' || raw.sdpMid.length > 64) return null;
    out.sdpMid = raw.sdpMid;
  } else if (raw.sdpMid === null) {
    out.sdpMid = null;
  }
  if (raw.sdpMLineIndex !== undefined && raw.sdpMLineIndex !== null) {
    if (!Number.isInteger(raw.sdpMLineIndex) || raw.sdpMLineIndex < 0 || raw.sdpMLineIndex > 64) {
      return null;
    }
    out.sdpMLineIndex = raw.sdpMLineIndex;
  } else if (raw.sdpMLineIndex === null) {
    out.sdpMLineIndex = null;
  }
  if (raw.usernameFragment !== undefined && raw.usernameFragment !== null) {
    if (typeof raw.usernameFragment !== 'string' || raw.usernameFragment.length > 256) {
      return null;
    }
    out.usernameFragment = raw.usernameFragment;
  }
  return out;
}

function sanitizeIcePayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (
    payload.sessionId !== undefined &&
    Object.prototype.hasOwnProperty.call(payload, 'candidate') &&
    typeof payload.candidate === 'object' &&
    payload.candidate !== null
  ) {
    if (!isValidSessionId(payload.sessionId)) return null;
    const candidate = sanitizeIceCandidateObject(payload.candidate);
    if (!candidate) return null;
    return { sessionId: payload.sessionId, candidate };
  }
  const candidate = sanitizeIceCandidateObject(payload);
  if (!candidate) return null;
  return { sessionId: isValidSessionId(payload.sessionId) ? payload.sessionId : null, candidate };
}

module.exports = {
  ALLOWED_ACTIONS,
  BRIDGE_ACTIONS,
  MAX_ACCELERATOR_LENGTH,
  MAX_SDP_LENGTH,
  MAX_ICE_CANDIDATE_LENGTH,
  IPC_CHANNELS,
  isAllowedAction,
  isBridgeAction,
  isValidAccelerator,
  isValidSessionId,
  sanitizeSdpPayload,
  sanitizeIcePayload,
};
