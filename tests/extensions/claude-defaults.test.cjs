'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { claudeDefaults } = require('../../dist-electron/extensions/infrastructure/claude-defaults.js');
const { ConfigurationService } = require('../../dist-electron/extensions/application/configuration-service.js');
const key = 'claudeCode.claudeProcessWrapper';
const launcher = path.resolve(__dirname, '../../dist-electron/assets/forge-claude-wrapper');
const linux = { skip: process.platform !== 'linux' };

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge claude '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cli = path.join(home, '.local/bin/claude');
  const dir = path.join(home, 'extension');
  const native = path.join(dir, 'resources/native-binary/claude');
  const elf = (file, machine, mode = 0o755) => {
    const buf = Buffer.alloc(20);
    buf.writeUInt32BE(0x7f454c46); buf[4] = 2; buf[5] = 1;
    buf.writeUInt16LE(machine, 18);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf); fs.chmodSync(file, mode);
  };
  elf(cli, 62);
  elf(native, 183);
  const state = { trusted: true, defaults: {}, user: {}, workspace: {}, id: 'anthropic.claude-code' };
  const service = overrides => new ConfigurationService({
    records: () => [{ id: state.id, configurationDefaults: state.defaults, configuration: [{ key, type: 'string' }] }],
    userStore: { read: () => state.user, write: () => assert.fail('user settings changed') },
    workspaceStore: () => ({ read: () => state.workspace, write: () => assert.fail('workspace settings changed') }),
    runtimeDefaults: claudeDefaults({ home, launcher, arch: 'x64', directory: () => dir,
      trustedLocal: () => state.trusted, ...overrides }),
  });
  return { home, cli, native, dir, elf, state, service };
}

test('Claude wrapper is only a default for a compatible local CLI and an unusable bundle', linux, t => {
  const { native, elf, state, service } = setup(t);
  const read = () => service().get(key);
  assert.equal(read(), launcher);
  assert.deepEqual(state.user, {});
  state.trusted = false;
  assert.equal(read(), '');
  state.trusted = true;
  state.id = 'someone.else';
  assert.equal(read(), '');
  state.id = 'anthropic.claude-code';
  state.defaults[key] = '/alt';
  assert.equal(read(), '/alt');
  state.user[key] = '';
  assert.equal(read(), '');
  state.workspace[key] = '/workspace/opt-in';
  assert.equal(read(), '/workspace/opt-in');
  state.defaults = state.user = state.workspace = {};
  elf(native, 62);
  assert.equal(read(), '');
  fs.chmodSync(native, 0o644);
  assert.equal(read(), launcher);
  assert.equal(service({ platform: 'darwin' }).get(key), '');
  assert.equal(service({ launcher: '/nonexistent' }).get(key), '');
});

test('Claude selection rejects other architectures, writable binaries and links outside the official install', linux, t => {
  const { cli, home, dir, elf, service } = setup(t);
  const read = () => service().get(key);
  elf(cli, 183);
  assert.equal(read(), '');
  elf(cli, 62, 0o777);
  assert.equal(read(), '');
  fs.unlinkSync(cli);
  const fake = path.join(home, 'workspace/bin');
  elf(fake, 62);
  fs.symlinkSync(fake, cli);
  assert.equal(read(), '');
  fs.unlinkSync(cli);
  const version = path.join(home, '.local/share/claude/versions/1.0');
  elf(version, 62);
  fs.symlinkSync(version, cli);
  assert.equal(read(), launcher);
  elf(path.join(dir, 'resources/native-binaries/linux-x64/claude'), 62);
  assert.equal(read(), '');
});

test('the launcher strips just the native binary, keeping argument boundaries and return status', linux, t => {
  const { home, cli, native } = setup(t);
  fs.writeFileSync(cli, '#!/bin/sh\nprintf "%s\\n" "$@"\nexit 25\n');
  const args = ['--input-format', 'stream-json', '$(false) *', 'a b', ''];
  for (const prefix of [[], [native], ['/opt/resources/native-binaries/linux-x64/claude']]) {
    const result = spawnSync(launcher, [...prefix, ...args], { env: { HOME: home }, encoding: 'utf8' });
    assert.equal(result.status, 25);
    assert.equal(result.stdout, args.join('\n') + '\n');
  }
  assert.equal(spawnSync(launcher, [], { env: { HOME: 'relative' } }).status, 126);
});
