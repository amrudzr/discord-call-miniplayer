'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  findDiscordTargets,
  isInjectedContent,
  injectTarget,
  uninjectTarget,
  getTargetStatus,
} = require('../scripts/injector');

test('injector discovers newest Discord app version and module', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-inj-'));
  try {
    const oldIndex = path.join(
      tmpDir,
      'Discord',
      'app-1.0.9200',
      'modules',
      'discord_desktop_core-1',
      'discord_desktop_core',
      'index.js'
    );
    const newIndex = path.join(
      tmpDir,
      'Discord',
      'app-1.0.9275',
      'modules',
      'discord_desktop_core-2',
      'discord_desktop_core',
      'index.js'
    );
    fs.mkdirSync(path.dirname(oldIndex), { recursive: true });
    fs.mkdirSync(path.dirname(newIndex), { recursive: true });
    fs.writeFileSync(oldIndex, "module.exports = require('./core.asar');\n", 'utf8');
    fs.writeFileSync(newIndex, "module.exports = require('./core.asar');\n", 'utf8');

    const targets = findDiscordTargets(tmpDir);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].version, 'app-1.0.9275');
    assert.equal(targets[0].coreModule, 'discord_desktop_core-2');

    // Inject twice should remain idempotent and preserve original backup
    injectTarget(targets[0], 'C:\\tools\\src\\main\\index.js');
    injectTarget(targets[0], 'C:\\tools\\src\\main\\index.js');

    const injectedContent = fs.readFileSync(targets[0].indexPath, 'utf8');
    assert.equal(isInjectedContent(injectedContent), true);
    assert.equal(getTargetStatus(targets[0]).injected, true);
    assert.equal(getTargetStatus(targets[0]).hasBackup, true);
    assert.equal(
      fs.readFileSync(targets[0].backupPath, 'utf8'),
      "module.exports = require('./core.asar');\n"
    );

    // Uninject restores original content and removes backup
    const res = uninjectTarget(targets[0]);
    assert.equal(res.changed, true);
    assert.equal(res.restoredFrom, 'backup');
    assert.equal(
      fs.readFileSync(targets[0].indexPath, 'utf8'),
      "module.exports = require('./core.asar');\n"
    );
    assert.equal(fs.existsSync(targets[0].backupPath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
