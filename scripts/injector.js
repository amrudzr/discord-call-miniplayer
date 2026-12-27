'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DISCORD_CHANNELS = ['Discord', 'DiscordPTB', 'DiscordCanary'];
const MARKER_START = '// >>> discord-call-miniplayer:start';
const MARKER_END = '// <<< discord-call-miniplayer:end';
const DEFAULT_ORIGINAL = "module.exports = require('./core.asar');\n";

function parseVersionTuple(dirName) {
  const match = /^app-(\d+)\.(\d+)\.(\d+)$/.exec(dirName);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersionsDesc(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.version[i] !== b.version[i]) return b.version[i] - a.version[i];
  }
  return 0;
}

function parseCoreModuleNum(dirName) {
  const match = /^discord_desktop_core-(\d+)$/.exec(dirName);
  return match ? Number(match[1]) : -1;
}

function findDiscordTargets(localAppData = process.env.LOCALAPPDATA) {
  if (!localAppData || !fs.existsSync(localAppData)) return [];

  const targets = [];

  for (const channel of DISCORD_CHANNELS) {
    const channelDir = path.join(localAppData, channel);
    if (!fs.existsSync(channelDir)) continue;

    let appDirs = [];
    try {
      appDirs = fs
        .readdirSync(channelDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => ({ name: d.name, version: parseVersionTuple(d.name) }))
        .filter((d) => d.version !== null)
        .sort(compareVersionsDesc);
    } catch {
      continue;
    }

    for (const appDir of appDirs) {
      const modulesDir = path.join(channelDir, appDir.name, 'modules');
      if (!fs.existsSync(modulesDir)) continue;

      let coreDirs = [];
      try {
        coreDirs = fs
          .readdirSync(modulesDir, { withFileTypes: true })
          .filter((d) => d.isDirectory() && parseCoreModuleNum(d.name) >= 0)
          .sort((a, b) => parseCoreModuleNum(b.name) - parseCoreModuleNum(a.name));
      } catch {
        continue;
      }

      if (coreDirs.length === 0) continue;

      const indexPath = path.join(
        modulesDir,
        coreDirs[0].name,
        'discord_desktop_core',
        'index.js'
      );

      if (fs.existsSync(indexPath)) {
        targets.push({
          channel,
          version: appDir.name,
          coreModule: coreDirs[0].name,
          indexPath,
          backupPath: `${indexPath}.bak`,
        });
        break; // Use newest app-* version for this channel
      }
    }
  }

  return targets;
}

function isInjectedContent(content) {
  return content.includes(MARKER_START) && content.includes(MARKER_END);
}

function buildHookBlock(mainEntryPath) {
  const normalized = mainEntryPath.replace(/\\/g, '/');
  return [
    MARKER_START,
    'try {',
    `  require(${JSON.stringify(normalized)});`,
    '} catch (err) {',
    "  console.error('[DiscordMiniplayer] Failed to load extension:', err);",
    '}',
    MARKER_END,
    '',
  ].join('\n');
}

function stripHookBlock(content) {
  const startIdx = content.indexOf(MARKER_START);
  const endIdx = content.indexOf(MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return content;

  const afterEnd = endIdx + MARKER_END.length;
  const trimmedAfter = content.slice(afterEnd).replace(/^\r?\n/, '');
  const before = content.slice(0, startIdx);
  const combined = before + trimmedAfter;
  return combined.trim().length > 0 ? combined : DEFAULT_ORIGINAL;
}

function injectTarget(target, mainEntryPath) {
  const current = fs.readFileSync(target.indexPath, 'utf8');
  const cleanOriginal = isInjectedContent(current) ? stripHookBlock(current) : current;

  if (!fs.existsSync(target.backupPath)) {
    fs.writeFileSync(target.backupPath, cleanOriginal, 'utf8');
  }

  const hookBlock = buildHookBlock(mainEntryPath);
  const nextContent = `${hookBlock}${cleanOriginal}`;
  fs.writeFileSync(target.indexPath, nextContent, 'utf8');

  return {
    channel: target.channel,
    version: target.version,
    indexPath: target.indexPath,
    backupPath: target.backupPath,
    updated: true,
  };
}

function uninjectTarget(target) {
  if (fs.existsSync(target.backupPath)) {
    const backup = fs.readFileSync(target.backupPath, 'utf8');
    fs.writeFileSync(target.indexPath, backup, 'utf8');
    fs.unlinkSync(target.backupPath);
    return {
      channel: target.channel,
      version: target.version,
      indexPath: target.indexPath,
      restoredFrom: 'backup',
      changed: true,
    };
  }

  const current = fs.readFileSync(target.indexPath, 'utf8');
  if (isInjectedContent(current)) {
    fs.writeFileSync(target.indexPath, stripHookBlock(current), 'utf8');
    return {
      channel: target.channel,
      version: target.version,
      indexPath: target.indexPath,
      restoredFrom: 'stripped',
      changed: true,
    };
  }

  return {
    channel: target.channel,
    version: target.version,
    indexPath: target.indexPath,
    restoredFrom: 'none',
    changed: false,
  };
}

function getTargetStatus(target) {
  const current = fs.readFileSync(target.indexPath, 'utf8');
  return {
    channel: target.channel,
    version: target.version,
    coreModule: target.coreModule,
    indexPath: target.indexPath,
    injected: isInjectedContent(current),
    hasBackup: fs.existsSync(target.backupPath),
  };
}

function runCli(argv = process.argv.slice(2)) {
  const command = argv[0] || 'status';
  const mainEntryPath = path.resolve(__dirname, '..', 'src', 'main', 'index.js');

  if (!fs.existsSync(mainEntryPath) && command === 'inject') {
    console.error(`Entry point not found: ${mainEntryPath}`);
    process.exitCode = 1;
    return;
  }

  const targets = findDiscordTargets();
  if (targets.length === 0) {
    console.error('No Discord Desktop installation found under %LOCALAPPDATA%.');
    process.exitCode = 1;
    return;
  }

  if (command === 'status') {
    console.log('Discord Call Miniplayer — Status');
    for (const target of targets) {
      const s = getTargetStatus(target);
      console.log(`  ${s.channel} (${s.version} / ${s.coreModule})`);
      console.log(`    Injected : ${s.injected ? 'YES' : 'NO'}`);
      console.log(`    Backup   : ${s.hasBackup ? 'YES' : 'NO'}`);
      console.log(`    File     : ${s.indexPath}`);
    }
    return;
  }

  if (command === 'inject') {
    for (const target of targets) {
      const res = injectTarget(target, mainEntryPath);
      console.log(`[INJECTED] ${res.channel} (${res.version})`);
      console.log(`  Target : ${res.indexPath}`);
      console.log(`  Backup : ${res.backupPath}`);
    }
    console.log('\nRestart Discord Desktop (Quit from System Tray, then reopen) to activate.');
    return;
  }

  if (command === 'uninject') {
    for (const target of targets) {
      const res = uninjectTarget(target);
      if (res.changed) {
        console.log(`[RESTORED] ${res.channel} (${res.version}) via ${res.restoredFrom}`);
      } else {
        console.log(`[CLEAN] ${res.channel} (${res.version}) was not injected`);
      }
      console.log(`  Target : ${res.indexPath}`);
    }
    console.log('\nRestart Discord Desktop (Quit from System Tray, then reopen) to apply.');
    return;
  }

  console.error(`Unknown command: ${command}. Use inject, uninject, or status.`);
  process.exitCode = 1;
}

if (require.main === module) {
  runCli();
}

module.exports = {
  MARKER_START,
  MARKER_END,
  findDiscordTargets,
  isInjectedContent,
  buildHookBlock,
  stripHookBlock,
  injectTarget,
  uninjectTarget,
  getTargetStatus,
};
