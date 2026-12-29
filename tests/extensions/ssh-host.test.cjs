'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { Frames, frame, maxFrame, packageName } = require('../../dist-electron/ssh-host/wire.js');
const { RemoteInstall } = require('../../dist-electron/ssh-host/install.js');
const { collectPackage } = require('../../dist-electron/extensions/infrastructure/hosts/ssh/package.js');
const { createSshLauncher, serverCommand } = require('../../dist-electron/extensions/infrastructure/hosts/ssh/launcher.js');
const { UtilityProcessExtensionHost } = require('../../dist-electron/extensions/infrastructure/hosts/utility-process-host.js');

function fixture(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'forge-ssh-test-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'extensions');
  const id = 'forge-tests.ssh';
  const dir = path.join(root, id, '1.0.0');
  const workspace = path.join(base, 'proyecto con ñ');
  fs.mkdirSync(workspace);
  fs.writeFileSync(path.join(workspace, 'archivo.txt'), 'En el disco');
  fs.cpSync(path.resolve(__dirname, '../fixtures/extensions/host/ssh'), dir, { recursive: true });
  const extension = { dir, id, version: '1.0.0', target: 'ssh', main: './extension.js',
    extensionMode: 'test', globalStoragePath: '/global', workspaceStoragePath: '/state' };
  return { base, root, extension, workspace };
}

test('las tramas SSH toleran fragmentación y agrupamiento y rechazan tamaños inválidos', () => {
  const messages = [{ a: 123 }, { b: 'prueba 😃' }, null, { x: 'a'.repeat(1000) }];
  const encoded = Buffer.concat(messages.map(frame));
  for (const chunk of [1, 2, 5, 40, 4096]) {
    const results = [];
    const reader = new Frames(value => results.push(value));
    for (let i = 0; i < encoded.length; i += chunk) reader.write(encoded.subarray(i, i + chunk));
    reader.end();
    assert.deepEqual(results, messages);
  }
  for (const length of [0, maxFrame + 1, 0xffffffff]) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(length);
    assert.throws(() => new Frames(() => {}).write(bytes), /longitud/);
  }
  const partial = new Frames(() => {});
  partial.write(encoded.subarray(0, 6));
  assert.throws(() => partial.end(), /interrumpió/);
  assert.throws(() => new Frames(() => {}).write(Buffer.from([0, 0, 0, 1, 42])), SyntaxError);
  assert.throws(() => serverCommand('abc'), /Tamaño/);
});

test('se transfiere la versión elegida sin incluir vecinas, enlaces ni archivos adicionales al autorizar', async t => {
  const { root, extension } = fixture(t);
  const prior = path.join(root, extension.id, '0.9.0');
  fs.mkdirSync(prior);
  fs.writeFileSync(path.join(prior, 'old.js'), 'old');
  const read = () => collectPackage(root, extension);
  const first = await read();
  assert.deepEqual(first.files.map(file => file.name), ['extension.js', 'package.json']);
  assert.equal((await read()).digest, first.digest);
  fs.writeFileSync(path.join(extension.dir, 'new.txt'), 'extra');
  assert.notEqual((await read()).digest, first.digest);
  await assert.rejects(collectPackage(root, { ...extension, version: '1.0.1' }), /almacén/);
  await assert.rejects(collectPackage(root, { ...extension, main: '../other' }), /manifiesto/);
  if (process.platform !== 'win32') {
    fs.symlinkSync(prior, path.join(extension.dir, 'outside'));
    await assert.rejects(read(), /enlace/);
  }
});

test('el receptor remoto impone nombres relativos, tamaño, bytes válidos y creación exclusiva', t => {
  const { base } = fixture(t);
  const dest = path.join(base, 'received');
  const install = new RemoteInstall(dest);
  for (const name of ['.', '../dir/a', '/absolute', 'a/b/../c', 'a\\b', 'c:test', 'f\0x', '.git/config'])
    assert.throws(() => packageName(name));
  const item = { name: 'área/archivo.bin', data: Buffer.from([0, 18, 250]).toString('base64') };
  install.add(item);
  assert.throws(() => install.add(item), /EEXIST/);
  assert.throws(() => install.add({ name: 'other', data: '????' }), /inválido/);
  assert.deepEqual([...fs.readFileSync(path.join(dest, item.name))], [0, 18, 250]);
});

test('una revocación durante la lectura impide el inicio de SSH', async t => {
  const { extension } = fixture(t);
  let live = true;
  const launcher = createSshLauncher({ target: 'fixture-only', authorized: () => live,
    executable: 'unused-test-ssh', read: async () => { live = false; return { files: [] }; } });
  const host = new UtilityProcessExtensionHost({ launcher, initialize: () => ({ extensions: [extension] }) });
  t.after(() => host.stop());
  await assert.rejects(host.start(), /autorización SSH/);
});

// Execute the real bootstrap and package in a local child process. This test
// never reads a user's SSH configuration or opens a network connection.
test('el servidor autónomo ejecuta el VSIX, conserva el canal RPC y retira su copia temporal', {
  skip: process.platform === 'win32', timeout: 12000,
}, async t => {
  const { base, extension, root, workspace } = fixture(t);
  const executable = path.join(base, 'local-process');
  fs.writeFileSync(executable, '#!/bin/sh\nfor arg do script=$arg; done\nexec sh -c "$script"\n', { mode: 0o700 });
  let allowed = true;
  const launcher = createSshLauncher({ target: 'fixture-only', executable, authorized: () => allowed,
    read: () => collectPackage(root, extension) });
  const calls = [];
  const host = new UtilityProcessExtensionHost({
    launcher, handshakeTimeoutMs: 5000, maxRestartsInWindow: 0,
    onRequest: async e => { calls.push(e.method); return true; },
    initialize: () => ({ workspace, trust: true, extensions: [{ ...extension, dir: '/extension' }],
      apiVersion: '1.85.0', configuration: {}, documents: [], editors: { editors: [], activeUri: null } }),
  });
  t.after(() => host.stop());
  await host.start();
  const { id } = extension;
  const request = (method, payload) => host.request(method, payload, { extensionId: id });
  const command = async name => (await request('commands.execute', { command: 'fixture.ssh.' + name, args: [] })).result;
  assert.equal((await request('lifecycle.activate', { id })).status, 'active');
  assert.equal(await command('write'), true);
  const result = await command('report');
  assert.equal(result.account, 'ssh-remote');
  assert.equal(result.cwd, workspace);
  assert.equal(result.root, workspace);
  assert.equal(result.scheme, 'file');
  assert.equal(result.disk, 'En el disco');
  assert.equal(result.api, result.disk);
  assert.deepEqual(result.matches, ['archivo.txt']);
  assert.equal(result.count, 1);
  assert.ok(calls.includes('storage.memento') && calls.includes('languages.register'));
  assert.deepEqual([...fs.readFileSync(path.join(workspace, 'escrito-por-ssh.bin'))], [65, 0, 213, 255]);
  assert.notEqual(result.directory, extension.dir);
  assert.equal(fs.existsSync(result.directory), true);
  allowed = false;
  await host.stop();
  for (let i = 0; i < 100 && fs.existsSync(result.directory); i++) await delay(15);
  assert.equal(fs.existsSync(path.dirname(result.directory)), false);
  assert.equal(fs.existsSync(extension.dir), true);
});
