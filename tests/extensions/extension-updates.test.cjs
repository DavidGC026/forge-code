'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createStoredZip } = require('./helpers/stored-zip.cjs');
const { ProfileConfig } = require('../../dist-electron/profile-config.js');
const { JsonExtensionRegistry } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { UpdateStore } = require('../../dist-electron/extensions/infrastructure/update-store.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { VsixPackageStore } = require('../../dist-electron/extensions/infrastructure/vsix-package-store.js');
const { InstallExtensionFromVsix } = require('../../dist-electron/extensions/application/install-extension-from-vsix.js');
const { CheckExtensionUpdates } = require('../../dist-electron/extensions/application/check-extension-updates.js');
const { ExtensionUpdates } = require('../../dist-electron/extensions/application/extension-updates.js');
const { RollbackExtension } = require('../../dist-electron/extensions/application/rollback-extension.js');

const id = 'forge-tests.format';
const source = { kind: 'open-vsx', targetPlatform: 'universal', verification: 'signature', preRelease: false };
const settings = (mode, paused = false) => ({ action: 'settings', mode, paused });
const policy = (channel, paused = false) => ({ action: 'policy', id, channel, paused });
function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-updates-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const directory = () => path.join(dir, 'pending');
  const config = new ProfileConfig(() => path.join(dir, 'config.json'));
  const registry = new JsonExtensionRegistry({ readConfig: config.read, writeConfig: config.write });
  const store = new UpdateStore({ read: config.read, write: config.write, directory });
  const manifestReader = new VscodeManifestReader();
  const packageStore = new VsixPackageStore({ rootDir: () => path.join(dir, 'extensions'), manifestReader });
  const installer = new InstallExtensionFromVsix({ packageStore, registry });
  const rollback = new RollbackExtension({ packageStore, registry, manifestReader,
    readManifestSource: dir => fs.readFileSync(path.join(dir, 'package.json'), 'utf8') });
  function bundle(version, extra) {
    const file = path.join(dir, crypto.randomUUID() + '.vsix');
    const data = JSON.stringify({ name: 'format', publisher: 'forge-tests', version, engines: { vscode: '^1.80.0' }, ...extra });
    const bytes = createStoredZip([{ name: 'extension/package.json', data }]);
    fs.writeFileSync(file, bytes);
    return { file, source, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  }
  const previous = bundle('1.0.0');
  installer.install(previous.file, { id, version: '1.0.0', source, sha256: previous.sha256 });
  const queries = [], downloads = [];
  const flags = { safe: false, now: Date.now() };
  const catalog = {
    async latestMetadata(key, choice) {
      queries.push({ key, choice });
      if (options.error) throw new Error('Sin conexión.');
      const version = choice.version ?? (choice.channel === 'preview' ? '2.1.0-beta.1' : '2.0.0');
      return { id: key, version, extensionDependencies: options.dependencies ?? [], extensionPack: [] };
    },
    async downloadVsix(meta) {
      const item = bundle(meta.version, options.manifest);
      downloads.push(item.file);
      if (options.wait) await options.wait;
      return { ...item, source: { ...source, verification: options.verification ?? 'signature',
        preRelease: meta.version.includes('-') } };
    },
  };
  const checker = new CheckExtensionUpdates({ catalog, registry });
  const launch = () => new ExtensionUpdates({ registry, installer, store, checker, catalog,
    changed() {}, now: () => flags.now, safeMode: () => flags.safe, deleteTemp: file => fs.rmSync(file) });
  return { updates: launch(), launch, queries, downloads, store, directory, registry, flags, rollback, config, dir };
}

test('manual by default, check-only on request and no local or unprovenanced names sent to Open VSX', async t => {
  const h = setup(t);
  await h.updates.check(true);
  assert.equal(h.queries.length, 0);
  const item = h.registry.get(id);
  h.registry.upsert({ ...item, id: 'local.private', source: { kind: 'local' } });
  h.registry.upsert({ ...item, id: 'local.unknown', source: undefined });
  await h.updates.request(settings('notify'));
  const state = h.launch();
  await state.check(true);
  assert.deepEqual(h.queries.map(x => x.key), [id]);
  assert.equal(h.downloads.length, 0);
  assert.equal(state.snapshot().available[0].latestVersion, '2.0.0');
  assert.equal(state.snapshot().checkedCount, 1);
  await assert.rejects(state.request({ ...policy('stable'), id: 'local.private' }));
  await assert.rejects(state.request(policy('not-a-channel')));
  await assert.rejects(state.request(settings('mystery')));
});

test('automatic download is single-flight, applied once on the next cold start and reversible with an automatic pause', async t => {
  const h = setup(t);
  const { updates } = h;
  await updates.request(settings('automatic'));
  await updates.request(policy('preview'));
  await Promise.all([updates.check(true), updates.check(true), updates.check(false)]);
  assert.equal(h.registry.get(id).version, '1.0.0');
  assert.equal(h.downloads.length, 1);
  assert.ok(!fs.existsSync(h.downloads[0]));
  assert.equal(updates.snapshot().staged[0].latestVersion, '2.1.0-beta.1');
  const restart = h.launch();
  restart.applyOnStartup();
  assert.equal(restart.snapshot().applied.length, 1);
  assert.equal(restart.snapshot().staged.length, 0);
  assert.deepEqual(fs.readdirSync(h.directory()), []);
  assert.equal(h.registry.get(id).version, '2.1.0-beta.1');
  assert.equal(h.registry.get(id).previousVersion.version, '1.0.0');
  assert.deepEqual(h.registry.get(id).updatePolicy, { channel: 'preview', paused: false });
  h.rollback.rollback(id);
  assert.equal(h.registry.get(id).version, '1.0.0');
  assert.equal(restart.snapshot().policies[id].paused, true);
  await restart.check(true);
  assert.equal(restart.snapshot().available.length, 0);
  await restart.check(false);
  assert.equal(restart.snapshot().available.length, 1);
  assert.equal(h.downloads.length, 1);
});

test('global pause, package pause and safe mode block automatic activation', async t => {
  const h = setup(t);
  const { updates } = h;
  await updates.request(settings('automatic'));
  await updates.check(true);
  h.flags.safe = true;
  h.launch().applyOnStartup();
  assert.equal(h.registry.get(id).version, '1.0.0');
  assert.equal(h.store.pending().length, 1);
  await updates.request(settings('automatic', true));
  assert.equal(h.store.pending().length, 0);
  h.flags.safe = false;
  await updates.check(true);
  assert.equal(h.downloads.length, 1);
  await updates.request(settings('automatic'));
  await updates.request({ action: 'check' });
  await updates.request(policy('stable', true));
  assert.deepEqual(fs.readdirSync(h.directory()), []);
  assert.equal(h.store.pending().length, 0);
  await updates.request(policy('stable'));
  await updates.check(false);
  await updates.request(settings('manual'));
  assert.equal(h.store.pending().length, 0);
});

test('pausing during transfer prevents staging and cleans the private temporary file', async t => {
  let finish;
  const h = setup(t, { wait: new Promise(resolve => { finish = resolve; }) });
  await h.updates.request(settings('automatic'));
  const done = h.updates.check(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.downloads.length, 1);
  await h.updates.request(policy('stable', true));
  finish();
  await done;
  assert.ok(!fs.existsSync(h.downloads[0]));
  assert.deepEqual(h.store.pending(), []);
});

test('reject stale or altered files, newly disabled packages, changes of installed hash and undeclared dependencies', async t => {
  for (const cause of ['mutated', 'removed', 'age', 'disabled', 'hash', 'channel', 'manifest', 'engine', 'linked']) {
    if (cause === 'linked' && process.platform === 'win32') continue;
    const h = setup(t, { manifest: cause === 'manifest' ? { extensionDependencies: ['other.new'] }
      : cause === 'engine' ? { engines: {} } : {} });
    await h.updates.request(settings('automatic'));
    await h.updates.check(true);
    const file = h.store.file(h.store.pending()[0]);
    if (cause === 'linked') { fs.renameSync(file, file + '.backup'); fs.symlinkSync(file + '.backup', file); }
    if (cause === 'mutated') fs.appendFileSync(file, '!');
    if (cause === 'removed') fs.rmSync(file);
    if (cause === 'age') h.flags.now += 15 * 86400000;
    if (cause === 'disabled') h.registry.upsert({ ...h.registry.get(id), enabled: false });
    if (cause === 'hash') h.registry.upsert({ ...h.registry.get(id), sha256: '1'.repeat(64) });
    if (cause === 'channel') h.registry.upsert({ ...h.registry.get(id), updatePolicy: { channel: 'preview', paused: false } });
    h.launch().applyOnStartup();
    assert.equal(h.registry.get(id).version, '1.0.0', cause);
    assert.deepEqual(h.store.pending(), []);
    assert.equal(h.registry.get('other.new'), null);
    assert.ok(!fs.existsSync(file));
  }
});

test('automatic updates require a signature and cannot install extra extensions', async t => {
  for (const options of [{ verification: 'unverified' }, { verification: 'sha256' }, { dependencies: ['other.new'] }]) {
    const h = setup(t, options);
    await h.updates.request(settings('automatic'));
    await h.updates.check(true);
    assert.equal(h.store.pending().length, 0);
    assert.equal(h.updates.snapshot().problems.length, 1);
    assert.ok(h.downloads.every(file => !fs.existsSync(file)));
    assert.equal(h.registry.get(id).version, '1.0.0');
  }
});

test('network failures remain visible and invalid pending paths cannot remove unrelated files', async t => {
  const h = setup(t, { error: true });
  const status = await h.updates.request({ action: 'check' });
  assert.deepEqual(status.problems, [{ id, message: 'Sin conexión.' }]);
  assert.equal(status.checking, false);
  const keep = path.join(h.dir, 'keep.vsix');
  fs.writeFileSync(keep, 'mine');
  fs.mkdirSync(h.directory());
  fs.writeFileSync(path.join(h.directory(), 'not-forge.vsix'), 'mine');
  h.config.write({ ...h.config.read(), extensionUpdates: { mode: 'automatic', paused: false },
    pendingExtensionUpdates: [{ id, sha256: '../keep.vsix', installedVersion: '1.0.0',
      latestVersion: '1.1.0', source, installedSha256: 'a'.repeat(64), savedAt: Date.now(), channel: 'stable' }] });
  h.launch().applyOnStartup();
  assert.equal(fs.readFileSync(keep, 'utf8'), 'mine');
  assert.deepEqual(fs.readdirSync(h.directory()), ['not-forge.vsix']);
  assert.deepEqual(h.store.pending(), []);
});
