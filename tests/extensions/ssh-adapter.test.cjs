'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { sshHost } = require('../../dist-electron/extensions/infrastructure/hosts/ssh/adapter.js');
const { SshExecution } = require('../../dist-electron/extensions/infrastructure/hosts/ssh/execution.js');
const { RemotePermissions } = require('../../dist-electron/extensions/application/remote-permissions.js');
const { UtilityProcessExtensionHost } = require('../../dist-electron/extensions/infrastructure/hosts/utility-process-host.js');

const workspace = 'ssh://user%40local/srv/proyecto%20uno';
const file = workspace + '/área.txt'.replace('á', '%C3%A1');
const physical = '/srv/proyecto uno/área.txt';
const id = 'forge-tests.ssh';
const version = '1.0.0';
const doc = { uri: file, version: 2, languageId: 'plaintext', content: 'Remote', isDirty: true };
const snapshot = {
  trust: true, apiVersion: '1.85.0', workspace, extensions: [],
  configuration: { 'editor.tabSize': 2, 'private.setting': 'local only' },
  scopes: { 'private.setting': { globalValue: 'private' } },
  documents: [doc, { ...doc, uri: '/local', content: 'private' },
    { ...doc, uri: 'ssh://other/srv/proyecto%20uno/file' }, { ...doc, uri: workspace + '/../other.txt' }],
  editors: { editors: [{ uri: file, selections: [], viewColumn: 1 }, { uri: '/local' }], activeUri: '/local' },
};

function harness(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-ssh-adapter-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'extensions');
  const dir = path.join(root, id, version);
  fs.cpSync(path.resolve(__dirname, '../fixtures/extensions/host/ssh'), dir, { recursive: true });
  const entry = { dir, version, id, main: './extension.js', extensionKind: ['workspace'], enabled: true,
    capabilities: { untrustedWorkspaces: {}, virtualWorkspaces: {} }, browser: null };
  const descriptor = { ...entry, extensionMode: 'test', target: 'ssh',
    globalStoragePath: '/local/global', workspaceStoragePath: '/local/workspace' };
  const permissions = new RemotePermissions();
  permissions.decide(workspace, true);
  const updates = [];
  const execution = new SshExecution({ get: () => entry, descriptor: () => descriptor,
    permissions, storageRoot: () => base, packageRoot: () => root, workspace: () => workspace,
    refresh: async reason => { updates.push(reason); }, safeMode: () => false });
  const adapter = sshHost({ descriptor, workspace, storageRoot: base, authorized: () => permissions.status(workspace).trusted });
  const request = (method, payload, delegate = async data => data) =>
    adapter.request({ extensionId: id, method, payload }, delegate);
  return { adapter, request, execution, permissions, updates, entry, descriptor };
}

test('SSH solo recibe los búferes, editores y preferencias permitidos de su carpeta', async t => {
  const { adapter } = harness(t);
  const data = adapter.initialize(snapshot);
  assert.deepEqual(data.documents, [{ ...doc, uri: physical }]);
  assert.deepEqual(data.configuration, { 'editor.tabSize': 2 });
  assert.deepEqual(data.scopes, {});
  assert.equal(data.editors.activeUri, null);
  assert.deepEqual(data.editors.editors, [{ uri: physical, selections: [], viewColumn: 1 }]);
  assert.ok(!JSON.stringify(data).includes('/local/'));
  assert.throws(() => adapter.initialize({ ...snapshot, trust: false }));
  const send = data => data;
  for (const uri of ['/local', file + '/../other', 'ssh://other/srv/proyecto%20uno/file', workspace + '0/file'])
    assert.equal(await adapter.forward('documents.sync', { uri }, send), null);
  const change = { kind: 'change', uri: file, document: doc };
  assert.deepEqual(await adapter.forward('documents.sync', change, send),
    { kind: 'change', uri: physical, document: { ...doc, uri: physical } });
  const args = { command: 'x', args: [{ $forgeResource: file }] };
  assert.equal((await adapter.forward('commands.execute', args, send)).args[0].$forgeResource, physical);
  await assert.rejects(adapter.forward('commands.execute', { args: [{ $forgeResource: '/local' }] }, send));
  assert.deepEqual(await adapter.forward('configuration.update', { values: snapshot.configuration }, send),
    { values: { 'editor.tabSize': 2 }, scopes: {} });
});

test('la API SSH conserva el equipo al abrir, editar, publicar marcas y navegar', async t => {
  const { adapter, request } = harness(t);
  assert.deepEqual(await request('documents.open', { uri: physical }, async data => {
    assert.equal(data.uri, file);
    return doc;
  }), { ...doc, uri: physical });
  const applied = await request('workspace.applyEdit', { files: [{ uri: physical }], rename: { uri: physical } },
    async data => {
      assert.equal(data.files[0].uri, file);
      assert.equal(data.rename.uri, file);
      return { applied: true, files: [file] };
    });
  assert.deepEqual(applied, { applied: true, files: [physical] });
  for (const method of ['languages.diagnostics', 'editors.show', 'editors.decorations', 'documents.save']) {
    assert.equal((await request(method, { uri: physical })).uri, file);
    await assert.rejects(request(method, { uri: '../local' }));
    await assert.rejects(request(method, { uri: '/local' }));
    await assert.rejects(request(method, { uri: 'ssh://other/srv/proyecto%20uno/foo' }));
  }
  const response = await request('languages.register', { op: 'register', definition: {
    filters: [{ language: 'plaintext', scheme: 'file' }, { scheme: 'private' }] } });
  assert.deepEqual(response.definition.filters, [{ language: 'plaintext', scheme: 'ssh' }]);
  const result = await adapter.forward('languages.provide', { uri: file }, async query => {
    assert.equal(query.uri, physical);
    return { kind: 'references', value: [{ uri: physical }, { uri: '/private/other' }] };
  });
  assert.deepEqual(result.value, [{ uri: file }]);
});

test('el host SSH no obtiene secretos, procesos ni llamadas locales y separa su almacenamiento', async t => {
  const { adapter, request, permissions } = harness(t);
  await assert.rejects(adapter.request({ extensionId: 'other', method: 'languages.ids' }, assert.fail));
  for (const method of ['storage.secrets', 'workspace.fs.readFile', 'workspace.files.find', 'features.terminal',
    'features.webviews', 'configuration.write', 'features.auth.resolve', 'features.debug', 'features.tasks']) {
    await assert.rejects(request(method, {}, assert.fail), { code: 'UNSUPPORTED_API' });
  }
  await assert.rejects(request('window.ui', { op: 'clipboard' }, assert.fail));
  await assert.rejects(request('window.ui', { op: 'question', question: { password: true } }, assert.fail));
  await request('storage.memento', { scope: 'workspace', state: { saved: true } });
  assert.deepEqual(adapter.initialize(snapshot).extensions[0].mementos, { global: {}, workspace: { saved: true } });
  permissions.clear();
  await assert.rejects(request('storage.memento', { scope: 'workspace', state: {} }), { code: 'CANCELLED' });
  await assert.rejects(adapter.forward('window.theme', {}, assert.fail), { code: 'CANCELLED' });
});

test('cancelar la aprobación, cambiar de versión o revocar mientras se pregunta no inicia una sesión', async t => {
  const { execution, entry, descriptor, permissions, updates } = harness(t);
  assert.equal(execution.placement(entry, 'trusted', false).target, 'blocked');
  assert.equal(await execution.change(workspace, id, version, true, async () => false), false);
  await assert.rejects(execution.change(workspace, id, '2.0.0', true, assert.fail));
  assert.throws(() => execution.host(descriptor));
  await assert.rejects(execution.change(workspace, id, version, true, async () => {
    permissions.clear();
    permissions.decide(workspace, true);
    return true;
  }));
  assert.equal(updates.length, 0);
  assert.equal(permissions.allowed(workspace, entry), false);
});

test('cambiar el paquete después de autorizarlo cancela la transferencia antes de iniciar OpenSSH', async t => {
  const { execution, entry, descriptor, updates } = harness(t);
  await execution.change(workspace, id, version, true, async info => info.files === 2 && info.bytes > 0);
  assert.deepEqual(execution.placement(entry, 'trusted', false).ssh, { workspace, authorized: true });
  assert.equal(execution.placement(entry, 'trusted', false).target, 'ssh');
  const adapter = execution.host(descriptor);
  fs.writeFileSync(path.join(entry.dir, 'added.txt'), 'unexpected');
  const host = new UtilityProcessExtensionHost({
    launcher: adapter.launcher, initialize: () => adapter.initialize(snapshot),
  });
  t.after(() => host.stop());
  await assert.rejects(host.start(), /paquete cambió/);
  assert.equal(await execution.change(workspace, id, version, false, assert.fail), true);
  assert.equal(execution.placement(entry, 'trusted', false).target, 'blocked');
  assert.equal(updates.length, 2);
});

test('el guardado solo se anuncia para documentos del destino SSH autorizado', async t => {
  const { adapter } = harness(t);
  for (const uri of ['/local', 'ssh://other/srv/proyecto%20uno/file']) {
    assert.deepEqual(await adapter.forward('documents.willSave', { uri, reason: 1, version: 3 }, assert.fail), []);
  }
  const data = await adapter.forward('documents.willSave', { uri: file, reason: 2, version: 3, hidden: true }, async v => v);
  assert.deepEqual(data, { uri: physical, reason: 2, version: 3 });
});
