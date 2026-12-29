'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { HostConfiguration, changedSettings } = require('../../dist-electron/extension-host/vscode-api/configuration.js');
const { hostSettings, writeHostSetting } = require('../../dist-electron/extensions/application/host-configuration.js');
const { ForgeWorkspaceSettingsStore } = require('../../dist-electron/extensions/infrastructure/forge-workspace-settings-store.js');

const entries = [
  { ownerId: 'a', key: 'a.enable', userValue: false, defaultValue: true, workspaceValue: true },
  { ownerId: 'a', key: 'a.format.width', defaultValue: 100, overrideValue: 80, workspaceValue: 60 },
  { ownerId: 'b', key: 'b.values', defaultValue: { array: [0] } },
  { ownerId: 'b', key: '__proto__.poison', defaultValue: true },
];

test('configuration exposes sections as enumerable data and preserves the actual scopes', () => {
  const { configuration, scopes } = hostSettings(entries, new Set());
  const source = new HostConfiguration({ configuration: () => configuration, scopes: () => scopes }, 'a');
  const section = source.getConfiguration('a');
  assert.deepEqual({ ...section }, { enable: true, format: { width: 60 } });
  assert.equal(section.get('format.width'), 60);
  assert.ok(section.has('format'));
  assert.deepEqual(section.inspect('enable'), {
    key: 'a.enable', globalValue: false, workspaceValue: true, defaultValue: true,
  });
  assert.equal(section.inspect('format.width').defaultValue, 80);
  const root = source.getConfiguration();
  assert.equal(root.get('__proto__.poison'), undefined);
  assert.equal({}.poison, undefined);
  root.get('b.values').array.push('x');
  root.b.values.array.push('x');
  assert.deepEqual(root.get('b.values.array'), [0]);
  assert.deepEqual(configuration['b.values'], { array: [0] });
});

test('restricted settings drop project overrides from values as well as inspect()', () => {
  const { configuration, scopes } = hostSettings(entries, new Set(['a.enable', 'a.format.width']));
  assert.equal(configuration['a.enable'], false);
  assert.equal(configuration['a.format.width'], 80);
  assert.equal(scopes['a.enable'].workspaceValue, undefined);
});

test('only real changes raise events and section boundaries are respected', () => {
  const source = new HostConfiguration({}, 'a');
  const before = { 'a.enabled': true, other: [1], old: 3 };
  const after = { 'a.enabled': false, other: [1], new: 1 };
  const keys = changedSettings(before, after);
  assert.deepEqual(keys, ['a.enabled', 'old', 'new']);
  const calls = [];
  const sub = source.onDidChangeConfiguration(event => calls.push(event));
  source.changed([]);
  source.changed(keys);
  sub.dispose();
  source.changed(keys);
  assert.equal(calls.length, 1);
  for (const key of ['a', 'a.enabled', 'old', 'new']) assert.ok(calls[0].affectsConfiguration(key));
  for (const key of ['a.enable', 'a.foo', 'other', 'ab']) assert.equal(calls[0].affectsConfiguration(key), false);
  source.onDidChangeConfiguration(e => calls.push(e));
  source.dispose();
  source.resume();
  source.changed(keys);
  assert.equal(calls.length, 1);
});

test('extensions can change their own declared settings and clear an explicit value', async () => {
  const writes = [];
  const service = { inspectAll: () => entries, setValue: (...args) => writes.push(args) };
  const request = async (method, payload, owner) => {
    assert.equal(method, 'configuration.write');
    return writeHostSetting(service, true, owner, payload);
  };
  const config = new HostConfiguration({ trusted: true, request }, 'a').getConfiguration();
  await config.update('a.enable', false, true);
  await config.update('a.enable', undefined, 3);
  await config.update('a.format.width', 90);
  assert.deepEqual(writes, [['a.enable', false, 'user'], ['a.enable', undefined, 'workspace'],
    ['a.format.width', 90, 'workspace']]);
  await assert.rejects(config.update('b.values', {}), /propias/);
  await assert.rejects(config.update('a.undeclared', true), /propias/);
  await assert.rejects(config.update('a.enable', 'x'.repeat(140000)), /128/);
  await assert.rejects(config.update('__proto__.poison', {}), /inválido/);
  await assert.rejects(config.update('a.enable', false, 7), /Ámbito/);
  await assert.rejects(new HostConfiguration({ trusted: false, request }, 'a').getConfiguration()
    .update('a.enable', true), /confianza/);
  assert.throws(() => writeHostSetting(service, false, 'a', { key: 'a.enable', scope: 'user', clear: true }), /confianza/);
  assert.equal(writes.length, 3);
});

test('workspace settings preserve corrupt input and refuse linked directories and files', t => {
  const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-project-'));
  t.after(() => fs.rmSync(workspaceDir, { recursive: true, force: true }));
  const store = new ForgeWorkspaceSettingsStore({ workspaceDir, warn() {} });
  const dir = path.join(workspaceDir, '.forge');
  const file = path.join(dir, 'settings.json');
  store.write({ enabled: true });
  fs.writeFileSync(file, '{ incomplete');
  assert.throws(() => store.write({ enabled: false }));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ incomplete');
  if (process.platform === 'win32') return;
  const outside = path.join(workspaceDir, 'other');
  fs.renameSync(dir, outside);
  fs.writeFileSync(path.join(outside, 'settings.json'), '{"private":true}');
  fs.symlinkSync(outside, dir);
  assert.deepEqual(store.read(), {});
  assert.throws(() => store.write({}));
  fs.unlinkSync(dir);
  fs.mkdirSync(dir);
  fs.symlinkSync(path.join(outside, 'settings.json'), file);
  assert.deepEqual(store.read(), {});
  assert.throws(() => store.write({}));
  assert.equal(fs.readFileSync(file, 'utf8'), '{"private":true}');
});

test('language defaults, user and workspace scopes retain other settings and restrict untrusted project values', async () => {
  const { ConfigurationService } = require('../../dist-electron/extensions/application/configuration-service.js');
  const { configurationChanges } = require('../../dist-electron/extension-host/vscode-api/configuration.js');
  const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
  const record = new VscodeManifestReader().read(JSON.stringify({
    publisher: 'forge', name: 'lang', engines: { vscode: '*' }, version: '1.0.0',
    contributes: { configuration: { properties: {
      'a.width': { scope: 'language-overridable', type: 'integer', enum: [0, 1, 2, 4, 8], default: 2 },
      'a.binary': { scope: 'machine', type: 'string', default: 'default' },
    } }, configurationDefaults: { '[javascript][typescript]': { 'a.width': 4, 'a.binary': 'never' } } },
  }));
  let project = { 'a.width': 8, '[javascript]': { 'a.width': 0, 'another.setting': 'keep' } };
  let user = { '[javascript]': { 'a.width': 1 } };
  const service = new ConfigurationService({
    records: () => [record], userStore: { read: () => user, write: val => { user = val; } },
    workspaceStore: () => ({ read: () => project, write: val => { project = val; } }),
  });
  const js = { languageId: 'javascript' }, ts = { languageId: 'typescript' };
  const make = (...restricted) => hostSettings(service.inspectAll(), new Set(restricted));
  let snapshot = make();
  const host = new HostConfiguration({ trusted: true, configuration: () => snapshot.configuration,
    scopes: () => snapshot.scopes, request: async (_, payload, owner) => writeHostSetting(service, true, owner, payload),
  }, record.id);
  const section = host.getConfiguration('a', js);
  assert.equal(section.width, 0);
  assert.equal(section.binary, 'default');
  assert.equal(host.getConfiguration('a', ts).width, 4);
  assert.equal(host.getConfiguration('a').width, 8);
  assert.equal(section.inspect('width').globalLanguageValue, 1);
  assert.equal(section.inspect('width').workspaceLanguageValue, 0);
  assert.equal(section.inspect('width').languageBlocks, undefined);
  const restricted = make('a.width');
  snapshot = restricted;
  assert.equal(host.getConfiguration('a', js).width, 1);
  assert.equal(host.getConfiguration('a', js).inspect('width').workspaceLanguageValue, undefined);
  snapshot = make();
  const previous = snapshot;
  await section.update('width', undefined, false);
  assert.deepEqual(project['[javascript]'], { 'another.setting': 'keep' });
  snapshot = make();
  const diff = configurationChanges(previous.configuration, snapshot.configuration, previous.scopes, snapshot.scopes);
  const changes = [];
  host.onDidChangeConfiguration(e => changes.push(e));
  host.changed(diff.keys, diff.languages);
  assert.equal(changes[0].affectsConfiguration('a'), true);
  assert.equal(changes[0].affectsConfiguration('a.width', js), true);
  assert.equal(changes[0].affectsConfiguration('a.width', ts), false);
  assert.equal(changes[0].affectsConfiguration('a.binary', js), false);
  assert.equal(section.width, 0, 'earlier reads keep their snapshot');
  assert.equal(host.getConfiguration('a', js).width, 1);
  await section.update('width', 0, true, true);
  assert.equal(user['[javascript]']['a.width'], 0);
  await section.update('width', undefined, true, true);
  assert.equal('[javascript]' in user, false);
  await section.update('width', 4, true, false);
  assert.equal(user['a.width'], 4);
  await assert.rejects(section.update('binary', 'illegal', false, true), /lenguaje/);
  await assert.rejects(section.update('width', 'text', false, true), /integer/);
  await assert.rejects(section.update('width', 3, false, true), /admite/);
  await assert.rejects(host.getConfiguration('a').update('width', 4, false, true), /lenguaje/);
  for (const languageId of ['__proto__', 'constructor', 'a][b', '', '../file']) {
    assert.throws(() => writeHostSetting(service, true, record.id, {
      key: 'a.width', scope: 'user', languageId, value: 4, clear: false,
    }), /lenguaje/);
  }
});

test('specific language selectors override combined ones, nested objects merge and arrays replace', () => {
  const { resolveLanguage, languageIds } = require('../../dist-electron/extensions/domain/language-settings.js');
  assert.deepEqual(languageIds('[cpp][cpp][c++]'), ['cpp', 'c++']);
  assert.deepEqual(languageIds('[js][__proto__]'), []);
  const base = { x: { a: 4, b: true }, tags: [1], other: true };
  const result = resolveLanguage([
    { ids: ['js'], globalLanguageValue: { x: { b: false }, tags: [] } },
    { ids: ['js', 'ts'], workspaceLanguageValue: { x: { c: null, b: true }, tags: [3] } },
  ], 'js', base);
  assert.deepEqual(result.value, { x: { a: 4, b: false, c: null }, tags: [], other: true });
  assert.equal(base.x.b, true);
});
