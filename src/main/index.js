'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const SINGLETON_KEY = '__DISCORD_CALL_MINIPLAYER_SUPERVISOR__';
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const SRC_ROOT = path.join(PROJECT_ROOT, 'src');
const SELF_FILE = path.resolve(__filename);
const CONTROLLER_PATH = path.join(__dirname, 'controller.js');
const RELOAD_DEBOUNCE_MS = 350;

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    return pkg && typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

function getConfigPaths() {
  const cfg = require('./config');
  return {
    configDir: cfg.getConfigDir(),
    triggerPath: cfg.getReloadTriggerPath(),
    statePath: cfg.getSupervisorStatePath(),
  };
}

function writeSupervisorState(statePath, version) {
  try {
    const dir = path.dirname(statePath);
    fs.mkdirSync(dir, { recursive: true });
    const payload = JSON.stringify(
      {
        pid: process.pid,
        version,
        projectRoot: PROJECT_ROOT,
        startedAt: Date.now(),
      },
      null,
      2
    );
    const tmpPath = `${statePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, payload, 'utf8');
    try {
      fs.renameSync(tmpPath, statePath);
    } catch {
      fs.writeFileSync(statePath, payload, 'utf8');
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
    }
  } catch (err) {
    console.warn('[DiscordMiniplayer] Unable to write supervisor state:', err.message);
  }
}

function cleanupSupervisorState(statePath) {
  try {
    if (!fs.existsSync(statePath)) return;
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (raw && raw.pid === process.pid) {
      fs.unlinkSync(statePath);
    }
  } catch {
    // ignore
  }
}

function clearSrcRequireCache() {
  const prefix = `${SRC_ROOT.toLowerCase()}${path.sep}`;
  const selfLower = SELF_FILE.toLowerCase();
  for (const key of Object.keys(require.cache)) {
    const keyLower = key.toLowerCase();
    if (keyLower === selfLower) continue;
    if (keyLower.startsWith(prefix)) {
      delete require.cache[key];
    }
  }
}

function readTriggerMtime(triggerPath) {
  try {
    return fs.statSync(triggerPath).mtimeMs;
  } catch {
    return -1;
  }
}

function readTriggerNonce(triggerPath) {
  try {
    if (!fs.existsSync(triggerPath)) return null;
    const raw = fs.readFileSync(triggerPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.nonce === 'string' ? parsed.nonce : raw;
  } catch {
    return null;
  }
}

function startSupervisor() {
  if (global[SINGLETON_KEY]) return;
  global[SINGLETON_KEY] = true;

  const { configDir, triggerPath, statePath } = getConfigPaths();
  let activeController = null;
  let watcher = null;
  let reloadTimer = null;
  let reloadSeq = 0;
  let isReloading = false;
  let lastTriggerMtimeMs = readTriggerMtime(triggerPath);
  let lastTriggerNonce = readTriggerNonce(triggerPath);

  function mountController({ isHotReload = false } = {}) {
    const version = readPackageVersion();
    let preserveVisibility = false;
    let manuallyHidden = false;
    let selectedVideoIndex = 0;
    let prevMainWindow = null;

    if (activeController) {
      try {
        const snapshot = activeController.getReloadSnapshot
          ? activeController.getReloadSnapshot()
          : {};
        preserveVisibility = Boolean(snapshot.wasVisible);
        manuallyHidden = Boolean(snapshot.manuallyHidden);
        if (Number.isInteger(snapshot.selectedVideoIndex) && snapshot.selectedVideoIndex >= 0) {
          selectedVideoIndex = snapshot.selectedVideoIndex;
        }
        prevMainWindow = snapshot.mainDiscordWindow || null;
        activeController.dispose({ forReload: isHotReload });
      } catch (err) {
        console.warn('[DiscordMiniplayer] Error disposing previous controller:', err.message);
      }
      activeController = null;
    }

    clearSrcRequireCache();
    const { createController } = require(CONTROLLER_PATH);
    reloadSeq += 1;
    activeController = createController({
      projectRoot: PROJECT_ROOT,
      version,
      reloadSeq,
      forceReinjectBridge: isHotReload,
      preserveVisibility,
      manuallyHidden,
      selectedVideoIndex,
      prevMainWindow,
    });
    activeController.start();
    writeSupervisorState(statePath, version);

    if (isHotReload) {
      console.log(`[DiscordMiniplayer] Hot-reloaded v${version} (seq=${reloadSeq}) without restarting Discord.`);
    } else {
      console.log(`[DiscordMiniplayer] Supervisor v${version} started from ${PROJECT_ROOT}`);
    }
  }

  function performHotReload() {
    if (isReloading) return;
    const mtimeMs = readTriggerMtime(triggerPath);
    if (mtimeMs < 0 || mtimeMs === lastTriggerMtimeMs) return;
    lastTriggerMtimeMs = mtimeMs;
    const nonce = readTriggerNonce(triggerPath);
    if (!nonce || nonce === lastTriggerNonce) return;
    lastTriggerNonce = nonce;

    isReloading = true;
    try {
      mountController({ isHotReload: true });
    } catch (err) {
      console.error('[DiscordMiniplayer] Hot-reload failed:', err);
    } finally {
      isReloading = false;
    }
  }

  function setupTriggerWatcher() {
    try {
      fs.mkdirSync(configDir, { recursive: true });
      watcher = fs.watch(configDir, { persistent: false }, (_eventType, filename) => {
        if (filename && String(filename) !== '.reload-trigger') return;
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          performHotReload();
        }, RELOAD_DEBOUNCE_MS);
      });
      watcher.on('error', (err) => {
        console.warn('[DiscordMiniplayer] Trigger watcher warning:', err.message);
      });
    } catch (err) {
      console.warn('[DiscordMiniplayer] Hot-reload watcher unavailable:', err.message);
    }
  }

  mountController({ isHotReload: false });
  setupTriggerWatcher();

  app.on('will-quit', () => {
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
    if (watcher) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
      watcher = null;
    }
    if (activeController) {
      try {
        activeController.dispose({ forReload: false });
      } catch {
        // ignore
      }
      activeController = null;
    }
    cleanupSupervisorState(statePath);
  });
}

startSupervisor();
