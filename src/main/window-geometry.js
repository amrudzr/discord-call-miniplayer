'use strict';

const SIZE_LIMITS = Object.freeze({
  minWidth: 220,
  maxWidth: 720,
  minVideoHeight: 96,
  maxVideoHeight: 460,
});

const WINDOW_SIZES = Object.freeze({
  audio: Object.freeze({ width: 220, height: 78 }),
  video: Object.freeze({ width: 220, height: 184 }),
});

const VIDEO_CHROME_HEIGHT = 88;
const MORE_DRAWER_HEIGHT = 44;
const SETTINGS_DRAWER_HEIGHT = 276;

function clampCustomDimension(value, min, max) {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function getExtraDrawerHeight({
  settingsOpen = false,
  moreOpen = false,
  measuredExtraHeight = null,
} = {}) {
  if (!settingsOpen && !moreOpen) return 0;
  if (Number.isFinite(measuredExtraHeight) && measuredExtraHeight >= 0) {
    return Math.min(480, Math.round(measuredExtraHeight));
  }
  if (settingsOpen) return SETTINGS_DRAWER_HEIGHT;
  if (moreOpen) return MORE_DRAWER_HEIGHT;
  return 0;
}

function computeWindowSize({
  hasVideo = false,
  customWidth = null,
  customVideoHeight = null,
  settingsOpen = false,
  moreOpen = false,
  measuredExtraHeight = null,
} = {}) {
  const baseTemplate = hasVideo ? WINDOW_SIZES.video : WINDOW_SIZES.audio;

  let width = baseTemplate.width;
  let height = baseTemplate.height;

  const clampedWidth = clampCustomDimension(
    customWidth,
    SIZE_LIMITS.minWidth,
    SIZE_LIMITS.maxWidth
  );
  if (clampedWidth !== null) {
    width = clampedWidth;
  }

  if (hasVideo) {
    const clampedVideoHeight = clampCustomDimension(
      customVideoHeight,
      SIZE_LIMITS.minVideoHeight,
      SIZE_LIMITS.maxVideoHeight
    );
    if (clampedVideoHeight !== null) {
      height = VIDEO_CHROME_HEIGHT + clampedVideoHeight;
    }
  }

  height += getExtraDrawerHeight({ settingsOpen, moreOpen, measuredExtraHeight });
  return { width, height };
}

function computeResizeBounds({
  hasVideo = false,
  startHeight = WINDOW_SIZES.audio.height,
  settingsOpen = false,
  moreOpen = false,
  measuredExtraHeight = null,
} = {}) {
  const extraDrawer = getExtraDrawerHeight({ settingsOpen, moreOpen, measuredExtraHeight });
  const minHeight = hasVideo
    ? VIDEO_CHROME_HEIGHT + SIZE_LIMITS.minVideoHeight + extraDrawer
    : startHeight;
  const maxHeight = hasVideo
    ? VIDEO_CHROME_HEIGHT + SIZE_LIMITS.maxVideoHeight + extraDrawer
    : startHeight;

  return {
    minWidth: SIZE_LIMITS.minWidth,
    maxWidth: SIZE_LIMITS.maxWidth,
    minHeight,
    maxHeight,
    extraDrawer,
  };
}

function computeVideoHeightFromWindowHeight({
  windowHeight,
  settingsOpen = false,
  moreOpen = false,
  measuredExtraHeight = null,
} = {}) {
  const extraDrawer = getExtraDrawerHeight({ settingsOpen, moreOpen, measuredExtraHeight });
  return clampCustomDimension(
    windowHeight - VIDEO_CHROME_HEIGHT - extraDrawer,
    SIZE_LIMITS.minVideoHeight,
    SIZE_LIMITS.maxVideoHeight
  );
}

function isRectVisibleOnDisplays({ x, y, width, height }, workAreas) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (!Array.isArray(workAreas) || workAreas.length === 0) return false;
  return workAreas.some((area) => {
    if (!area) return false;
    return (
      x + width > area.x + 20 &&
      x < area.x + area.width - 20 &&
      y + height > area.y + 20 &&
      y < area.y + area.height - 20
    );
  });
}

function computeDefaultPosition(width, height, primaryWorkArea) {
  return {
    x: Math.round(primaryWorkArea.x + primaryWorkArea.width - width - 20),
    y: Math.round(primaryWorkArea.y + primaryWorkArea.height - height - 20),
  };
}

module.exports = {
  SIZE_LIMITS,
  WINDOW_SIZES,
  VIDEO_CHROME_HEIGHT,
  MORE_DRAWER_HEIGHT,
  SETTINGS_DRAWER_HEIGHT,
  clampCustomDimension,
  getExtraDrawerHeight,
  computeWindowSize,
  computeResizeBounds,
  computeVideoHeightFromWindowHeight,
  isRectVisibleOnDisplays,
  computeDefaultPosition,
};
