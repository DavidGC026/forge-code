'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SshProfileStore } = require('../../dist-electron/extensions/infrastructure/ssh-profile-store');
const { ProfileConfig } = require('../../dist-electron/profile-config');
const { SshExecution } = require('../../dist-electron/extensions/infrastructure/hosts/ssh/execution');
const { RemotePermissions } = require('../../dist-electron/extensions/application/remote-permissions');
const { selection, allowedPreferences } = require('../../dist-electron/extensions/domain/ssh-profile');

const workspace = 'ssh://local/srv/proyecto';
const a = { id: 'forge-tests.ssh', version: '1.0.0' };
const b = { id: 'forge-tests.link', version: '1.0.0' };
const settings = { 'editor.tabSize': 4, 'editor.insertSpaces': false, 'files.eol': '\n' };
const proposal = { packages: [a, b], settings };

function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-ssh-selection-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function server(t) {
  const base = temp(t);
  const root = path.join(base, 'extensions');
  const records = [a, b].map(item => {
    const dir = path.join(root, item.id, item.version);
    fs.cpSync(path.resolve(__dirname, '../fixtures/extensions/host/', item.id.split('.')[1]), dir, { recursive: true });
    const { main } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return { ...item, main, dir, enabled: true, capabilities: { untrustedWorkspaces: {}, virtualWorkspaces: {} },
      extensionKind: ['workspace'], browser: null, sha256: 'original' };
  });
  const permissions = new RemotePermissions();
  const changes = [];
  const get = id => records.find(item => item.id === id);
  const descriptor = item => ({ ...item, target: 'ssh', extensionMode: 'test' });
  const options = { permissions, storageRoot: () => base, packageRoot: () => root,
    workspace: () => workspace, safeMode: () => false, get, descriptor, list: () => records,
    refresh: async reason => { changes.push(reason); }, settings: () => ({ 'editor.tabSize': 3, private: 'local' }) };
  const execution = new SshExecution(options);
  permissions.decide(workspace, true);
  const current = () => execution.profile(workspace).current;
  const apply = (confirm, input = proposal) => execution.apply(workspace, permissions.revision, input, confirm);
  return { current, apply, execution, permissions, changes, get, descriptor, options };
}

test('una selección solo admite versiones exactas y las tres preferencias de edición', () => {
  assert.deepEqual(selection(proposal), proposal);
  assert.deepEqual(allowedPreferences({ ...settings, 'editor.secret': 'local', token: 'private' }), settings);
  for (const settings of [{ 'editor.tabSize': 0 }, { 'editor.tabSize': 33 }, { 'editor.tabSize': 1.2 },
    { 'editor.insertSpaces': 'true' }, { 'files.eol': '/ruta' }, { ai: {} }, { '__unexpected': true }]) {
    assert.throws(() => selection({ ...proposal, settings }));
  }
  for (const packages of [null, [a, a], [{ id: a.id, version: '*' }], [{ id: '../ss', version: '1' }],
    [null], new Array(2), Array.from({ length: 17 }, (_, i) => ({ ...a, id: 'foo.ext' + i }))])
    assert.throws(() => selection({ ...proposal, packages }));
});

test('almacenamiento separado por perfil, carpeta y equipo, sin permisos, rutas ni campos extra', t => {
  const base = temp(t);
  const file = path.join(base, 'extension-ssh-profiles.json');
  const create = () => new SshProfileStore(new ProfileConfig(() => file));
  const store = create();
  store.set(workspace, { ...proposal, grant: true, packages: [{ ...a, sha256: 'omit', dir: '/local/path' }, b] });
  assert.deepEqual(create().get(workspace), proposal);
  assert.equal(store.get('ssh://local/srv/otro'), undefined);
  assert.equal(store.get('ssh://other/srv/proyecto'), undefined);
  assert.equal(new SshProfileStore(new ProfileConfig(() => file + '.b')).get(workspace), undefined);
  const bytes = fs.readFileSync(file, 'utf8');
  assert.ok(!/grant|\/local|omit|proyecto|ssh:/.test(bytes));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => store.set('ssh://local/../etc', proposal));
  store.set(workspace);
  assert.equal(create().get(workspace), undefined);
  fs.writeFileSync(file, '{');
  assert.throws(() => store.set(workspace, proposal), /extension-ssh-profiles/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
});

test('la revisión une las versiones y las preferencias con un solo reinicio y filtra todo lo demás', async t => {
  const { execution, changes, get, descriptor, current, apply } = server(t);
  assert.deepEqual(current(), { packages: [], settings: { 'editor.tabSize': 3 } });
  assert.equal(await apply(async plan => {
    assert.deepEqual(plan.packages.map(({ id, version }) => ({ id, version })), [a, b]);
    assert.ok(plan.packages.every(item => item.bytes > 0 && item.files >= 2));
    assert.deepEqual(current().packages, []);
    return true;
  }), true);
  assert.deepEqual(current(), proposal);
  assert.equal(changes.length, 1);
  const adapter = execution.host(descriptor(get(a.id)));
  const initial = { workspace, apiVersion: '1.85.0', trust: true, documents: [], configuration: { local: true } };
  assert.deepEqual(adapter.initialize(initial).configuration, settings);
  const next = await adapter.forward('configuration.update', { values: { 'editor.tabSize': 8, local: true } }, input => input);
  assert.deepEqual(next, { values: settings, scopes: {} });
  await apply(async () => true, { packages: [a], settings: {} });
  assert.deepEqual(current(), { packages: [a], settings: {} });
  assert.throws(() => adapter.initialize(initial), /permiso/);
  assert.deepEqual(execution.host(descriptor(get(a.id))).initialize(initial).configuration, {});
  assert.throws(() => execution.host(descriptor(get(b.id))), /permiso/);
  await apply(assert.fail, { packages: [], settings: {} });
  assert.deepEqual(current().packages, []);
  assert.equal(changes.length, 3);
});

test('cancelar el plan conserva intacta la sesión y una versión ausente impide aplicar el resto', async t => {
  const { current, changes, apply, get } = server(t);
  await apply(async () => true, { packages: [b], settings: {} });
  const prior = current();
  assert.equal(await apply(async () => false), false);
  assert.deepEqual(current(), prior);
  get(a.id).version = '2.0.0';
  await assert.rejects(apply(assert.fail), /no están disponibles/);
  assert.deepEqual(current(), prior);
  assert.equal(changes.length, 1);
});

test('una decisión tardía no recupera permisos revocados ni autoriza otros bytes', async t => {
  const { current, apply, changes, permissions, execution, get, options } = server(t);
  const revision = permissions.revision;
  await assert.rejects(apply(async () => { get(a.id).sha256 = 'changed'; return true; }), /instalación cambió/);
  await assert.rejects(apply(async () => { permissions.forget(b.id); return true; }), /sesión SSH/);
  await assert.rejects(execution.apply(workspace, revision, proposal, assert.fail), /sesión SSH/);
  assert.deepEqual(current().packages, []);
  await assert.rejects(apply(async () => { permissions.clear(); return true; }), /sesión SSH/);
  assert.throws(current, /sesión SSH/);
  assert.equal(permissions.preferences(workspace), undefined);
  permissions.decide(workspace, true);
  options.safeMode = () => true;
  assert.throws(current, /sesión SSH/);
  assert.deepEqual(changes, []);
});
