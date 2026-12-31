'use strict';

const ALLOWED_ACTIONS = Object.freeze(
  new Set([
    'toggle-mute',
    'toggle-deafen',
    'toggle-camera',
    'toggle-screenshare',
    'disconnect',
    'accept-call',
    'accept-call-video',
    'decline-call',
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
    'accept-call',
    'accept-call-video',
    'decline-call',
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
const MAX_EXTRA_HEIGHT = 480;
const LOOPBACK_BANDWIDTH_KBPS = 15000;
const LOOPBACK_BITRATE_FMTP = Object.freeze([
  ['x-google-start-bitrate', '4000'],
  ['x-google-max-bitrate', '15000'],
]);
const ALLOWED_FEATURE_QUERIES = Object.freeze(new Set(['videoStats']));
const PRIMARY_VIDEO_RTPMAP_RE = /^a=rtpmap:(\d+)\s+(?:VP8|VP9|H264|AV1)\/\d+/i;
const FMTP_LINE_RE = /^a=fmtp:(\d+)\s+(.*)$/;

function appendMissingFmtpParams(existingValue) {
  const parts = existingValue
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  const existingKeys = new Set(parts.map((p) => p.split('=')[0].trim().toLowerCase()));
  for (const [key, val] of LOOPBACK_BITRATE_FMTP) {
    if (!existingKeys.has(key)) {
      parts.push(`${key}=${val}`);
    }
  }
  return parts.join(';');
}

function tuneVideoMediaSection(sectionLines) {
  let hasBandwidth = false;
  let bandwidthInsertIdx = 1;
  let seenAttribute = false;
  const primaryPts = new Set();
  const fmtpIndexByPt = new Map();

  // RFC 4566 header order inside m=: m=, i=, c=, b=, k=, a=
  for (let i = 1; i < sectionLines.length; i += 1) {
    const line = sectionLines[i];
    if (!seenAttribute && (/^i=/.test(line) || /^c=/.test(line))) {
      bandwidthInsertIdx = i + 1;
      continue;
    }
    if (/^b=(?:AS|TIAS):/i.test(line)) {
      hasBandwidth = true;
      continue;
    }
    if (/^[ak]=/.test(line)) {
      seenAttribute = true;
    }
    const rtpMatch = line.match(PRIMARY_VIDEO_RTPMAP_RE);
    if (rtpMatch) {
      primaryPts.add(rtpMatch[1]);
      continue;
    }
    const fmtpMatch = line.match(FMTP_LINE_RE);
    if (fmtpMatch) {
      fmtpIndexByPt.set(fmtpMatch[1], i);
    }
  }

  const bitrateTokenStr = LOOPBACK_BITRATE_FMTP.map(([k, v]) => `${k}=${v}`).join(';');
  const updated = sectionLines.slice();

  // Update existing fmtp lines on primary video codecs
  for (const pt of primaryPts) {
    if (fmtpIndexByPt.has(pt)) {
      const idx = fmtpIndexByPt.get(pt);
      const match = updated[idx].match(FMTP_LINE_RE);
      if (match) {
        updated[idx] = `a=fmtp:${pt} ${appendMissingFmtpParams(match[2])}`;
      }
    }
  }

  // Insert bandwidth line and missing fmtp lines (reverse index order or single pass build)
  const out = [];
  for (let i = 0; i < updated.length; i += 1) {
    if (!hasBandwidth && i === bandwidthInsertIdx) {
      out.push(`b=AS:${LOOPBACK_BANDWIDTH_KBPS}`);
    }
    const line = updated[i];
    out.push(line);
    const rtpMatch = line.match(PRIMARY_VIDEO_RTPMAP_RE);
    if (rtpMatch && !fmtpIndexByPt.has(rtpMatch[1])) {
      out.push(`a=fmtp:${rtpMatch[1]} ${bitrateTokenStr}`);
    }
  }
  if (!hasBandwidth && bandwidthInsertIdx >= updated.length) {
    out.push(`b=AS:${LOOPBACK_BANDWIDTH_KBPS}`);
  }
  return out;
}

/**
 * Optimizes all m=video sections in a loopback SDP for immediate high-bitrate,
 * low-pacing-delay delivery without breaking non-video or RTX payloads.
 */
function tuneLoopbackSdp(sdp) {
  if (!sdp || typeof sdp !== 'string') return sdp;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(/\r?\n/);

  const sessionLines = [];
  const mediaSections = [];
  let currentSection = null;

  for (const line of lines) {
    if (line.startsWith('m=')) {
      if (currentSection) mediaSections.push(currentSection);
      currentSection = [line];
    } else if (currentSection) {
      currentSection.push(line);
    } else {
      sessionLines.push(line);
    }
  }
  if (currentSection) mediaSections.push(currentSection);

  const outLines = sessionLines.slice();
  for (const section of mediaSections) {
    if (section[0].startsWith('m=video ')) {
      outLines.push(...tuneVideoMediaSection(section));
    } else {
      outLines.push(...section);
    }
  }
  return outLines.join(eol);
}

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
  SYNC_CONTENT_HEIGHT: 'miniplayer:sync-content-height',
  UPDATE_SETTING: 'miniplayer:update-setting',
  QUERY_FEATURE: 'miniplayer:query-feature',
  FEATURE_RESULT: 'miniplayer:feature-result',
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

function isValidExtraHeight(value) {
  const num = Number(value);
  return Number.isFinite(num) && Number.isInteger(num) && num >= 0 && num <= MAX_EXTRA_HEIGHT;
}

function isAllowedFeatureQuery(name) {
  return typeof name === 'string' && ALLOWED_FEATURE_QUERIES.has(name);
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
  ALLOWED_FEATURE_QUERIES,
  MAX_ACCELERATOR_LENGTH,
  MAX_SDP_LENGTH,
  MAX_ICE_CANDIDATE_LENGTH,
  MAX_EXTRA_HEIGHT,
  IPC_CHANNELS,
  isAllowedAction,
  isBridgeAction,
  isAllowedFeatureQuery,
  isValidAccelerator,
  isValidSessionId,
  isValidExtraHeight,
  sanitizeSdpPayload,
  sanitizeIcePayload,
  tuneLoopbackSdp,
};
