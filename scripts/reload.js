'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  getConfigDir,
  getReloadTriggerPath,
  getSupervisorStatePath,
} = require('../src/main/config');

function normalizeDir(p) {
  if (!p || typeof p !== 'string') return '';
  return path.resolve(p).replace(/\\/g, '/').toLowerCase();
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function readSupervisorState(statePath = getSupervisorStatePath()) {
  try {
    if (!fs.existsSync(statePath)) return null;
    const data = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (!data || typeof data !== 'object') return null;
    const alive = isProcessAlive(Number(data.pid));
    return { ...data, alive };
  } catch {
    return null;
  }
}

function writeReloadTrigger(triggerPath = getReloadTriggerPath(), reason = 'manual') {
  const dir = path.dirname(triggerPath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify({
    timestamp: Date.now(),
    nonce: crypto.randomBytes(6).toString('hex'),
    reason: String(reason || 'manual').slice(0, 64),
  });
  const tmpPath = `${triggerPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  try {
    fs.renameSync(tmpPath, triggerPath);
  } catch {
    fs.writeFileSync(triggerPath, payload, 'utf8');
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
  return payload;
}

function triggerHotReload({ appDataOverride, reason = 'manual', expectedProjectRoot } = {}) {
  const statePath = getSupervisorStatePath(appDataOverride);
  const triggerPath = getReloadTriggerPath(appDataOverride);
  const state = readSupervisorState(statePath);

  if (!state || !state.alive) {
    return { ok: false, reason: 'NO_LIVE_SUPERVISOR', state };
  }

  if (expectedProjectRoot && state.projectRoot) {
    if (normalizeDir(expectedProjectRoot) !== normalizeDir(state.projectRoot)) {
      return { ok: false, reason: 'PATH_MISMATCH', state };
    }
  }

  writeReloadTrigger(triggerPath, reason);
  return { ok: true, reason: 'TRIGGERED', state, triggerPath };
}

function runCli(argv = process.argv.slice(2)) {
  const isCheck = argv.includes('--check');
  const isQuiet = argv.includes('--quiet');
  const projectRoot = path.resolve(__dirname, '..');

  if (isCheck) {
    const state = readSupervisorState();
    const match =
      state &&
      state.alive &&
      (!state.projectRoot || normalizeDir(state.projectRoot) === normalizeDir(projectRoot));
    if (!isQuiet) {
      if (match) {
        console.log(`HOT_RELOAD_READY:${state.pid}:${state.version || 'unknown'}`);
      } else {
        console.log('RESTART_REQUIRED');
      }
    }
    process.exitCode = match ? 0 : 2;
    return;
  }

  const res = triggerHotReload({
    reason: argv.includes('--update') ? 'update' : 'cli-reload',
    expectedProjectRoot: projectRoot,
  });

  if (res.ok) {
    console.log(
      `[OK] Hot-reload signal sent to Discord (PID ${res.state.pid}, supervisor v${res.state.version || '?'}). No Discord restart required!`
    );
    return;
  }

  if (res.reason === 'PATH_MISMATCH') {
    console.log(
      `[INFO] Active supervisor is running from a different path (${res.state.projectRoot}). Restart Discord once to switch to ${projectRoot}.`
    );
    process.exitCode = 2;
    return;
  }

  console.log(
    '[INFO] Hot-reload supervisor is not active in Discord right now (first install, upgrading from <= v2.3.1, or Discord is closed).'
  );
  console.log(`       Config folder: ${getConfigDir()}`);
  console.log('       Fully quit Discord from the System Tray and reopen it once to enable hot-reload.');
  process.exitCode = 2;
}

if (require.main === module) {
  runCli();
}

module.exports = {
  isProcessAlive,
  readSupervisorState,
  writeReloadTrigger,
  triggerHotReload,
};
