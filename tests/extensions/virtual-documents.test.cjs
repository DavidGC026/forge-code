'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, Uri } = require('../../dist-electron/extension-host/vscode-api/primitives');
const { resourcePath, resourceUri } = require('../../dist-electron/extension-host/vscode-api/resource-uri');
const { createFileSystemApi } = require('../../dist-electron/extension-host/vscode-api/workspace-fs');
const { HostVirtualDocuments } = require('../../dist-electron/extension-host/virtual-documents');
const { ExtensionFileSystem } = require('../../dist-electron/extensions/application/extension-file-system');
const { VirtualDocuments } = require('../../dist-electron/extensions/application/virtual-documents');
const { virtualScheme, virtualLimits } = require('../../dist-electron/extensions/domain/virtual-documents');
const { virtualTabs } = require('../../src/extensions/virtualDocuments.ts');
const owner = 'test.preview', other = 'test.reader';
const target = Uri.from({ scheme: 'report', authority: 'forge', path: '/Análisis 100%.md', query: 'v=2', fragment: 'fin' });
const uri = resourcePath(target);

test('conserva rutas, autoridad, consulta y fragmento en documentos virtuales y opacos', () => {
  assert.equal(uri, 'report://forge/An%C3%A1lisis%20100%25.md?v=2#fin');
  assert.equal(virtualScheme(uri), 'report');
  assert.deepEqual(resourceUri(uri), target);
  assert.deepEqual(resourceUri('says:Hola%20mundo'), Uri.from({ scheme: 'says', path: 'Hola mundo' }));
  for (const value of ['file:///path', 'ssh://host/w', 'C:/file', 'vscode:abc', 'http://path', 'forge-worker://view',
    'javascript:test', 'data:text/plain,test', 'a b:/path', 'report:%XX', 'report:x%00', 'report://a\\path']) {
    assert.equal(virtualScheme(value), undefined);
  }
});

function setup(t) {
  let trusted = true;
  const requests = [], views = [], hidden = [], warnings = [];
  const host = new HostVirtualDocuments({
    send: async (id, name, data) => { assert.equal(name, 'virtual'); return broker.update(id, data); },
    warn: (id, text) => warnings.push([id, text]),
  });
  const broker = new VirtualDocuments({
    trusted: () => trusted,
    send: (id, event) => { requests.push({ id, event }); return host.accept(id, event); },
    present: async (uri, update, placement) => { views.push({ uri, update, placement }); return true; },
    adopted: (id, uri, document) => hidden.push({ id, uri, document }),
  });
  broker.begin([owner, other]);
  const changes = new EventEmitter();
  const register = (provideTextDocumentContent, id = owner, scheme = 'report') =>
    host.workspace(id).registerTextDocumentContentProvider(scheme, {
      onDidChange: changes.event, provideTextDocumentContent,
    });
  t.after(() => { broker.begin([]); host.release(); changes.dispose(); });
  return { register, host, broker, requests, views, hidden, warnings, changes, untrust() { trusted = false; } };
}

test('sin acceso al disco incluso si el URI virtual parece una ruta relativa', async () => {
  const disk = new ExtensionFileSystem({
    scopesFor: () => assert.fail('No se debe resolver el esquema contra el disco'),
    fs: { stat: () => assert.fail('No se debe consultar el archivo'), writeFile: () => assert.fail('No se debe escribir') },
  });
  const api = createFileSystemApi((method, data) => disk.handle(owner, method, data));
  assert.equal(api.isWritableFileSystem('report'), undefined);
  assert.equal(api.isWritableFileSystem('file'), true);
  for (const value of [target, 'says:text', 'data:payload', 'forge:resource']) {
    await assert.rejects(api.writeFile(value, new Uint8Array(1)), { code: 'NoPermissions' });
    await assert.rejects(api.stat(value), { code: 'NoPermissions' });
  }
});

test('dos lectores comparten la carga, sin abrir una pestaña ni confundir el proveedor', async t => {
  const { register, broker, requests, views } = setup(t);
  register(() => undefined, other);
  const provider = register((resource, token) => {
    assert.deepEqual(resource, target);
    assert.equal(token.isCancellationRequested, false);
    return 'hola';
  });
  const [a, b] = await Promise.all([broker.read(owner, uri), broker.read(other, uri)]);
  assert.equal(a.content, 'hola');
  assert.equal(b, a);
  assert.deepEqual(requests.map(item => item.id), [other, owner]);
  assert.deepEqual(views, []);
  assert.equal(await broker.show(other, uri, { preserveFocus: true, viewColumn: 2 }), true);
  assert.deepEqual(views[0].placement, { preserveFocus: true, viewColumn: 2 });
  assert.equal(views[0].update.name, 'Análisis 100%.md');
  assert.equal(views[0].update.owner, owner);
  assert.equal(broker.update(other, { action: 'dispose', id: 2 }), false);
  provider.dispose();
  assert.equal(views[1].update.action, 'close');
  assert.equal(broker.visible(uri), false);
  await assert.rejects(broker.read(other, uri));
});

test('rechaza registros reservados, lecturas sin permiso y texto excesivo', async t => {
  const { register, broker, host, untrust, requests } = setup(t);
  for (const scheme of ['file', 'SSH', 'http', 'command', 'forge-view', 'bad space']) {
    assert.throws(() => register(() => 'texto', owner, scheme), /permitido/);
    assert.equal(broker.update(owner, { action: 'register', scheme, id: 1 }), false);
  }
  register(() => 'a'.repeat(virtualLimits.characters + 1));
  assert.equal(await host.accept(other, { action: 'provide', ticket: 1, uri, id: 1 }), null);
  await assert.rejects(broker.read('not-loaded', uri));
  assert.equal(requests.length, 0);
  await assert.rejects(broker.read(other, uri));
  const size = requests.length;
  untrust();
  await assert.rejects(broker.read(owner, uri));
  assert.equal(requests.length, size);
});

test('cancela al perder el permiso durante una lectura y descarta el texto tardío', async t => {
  const { register, broker, views } = setup(t);
  const { promise, resolve } = Promise.withResolvers();
  let cancelled = false;
  register((_resource, token) => {
    token.onCancellationRequested(() => { cancelled = true; });
    return promise;
  });
  const opening = broker.show(other, uri, { preserveFocus: false });
  broker.begin([]);
  assert.equal(cancelled, true);
  resolve('tarde');
  await assert.rejects(opening);
  assert.deepEqual(views, []);
});

test('una actualización oculta queda con el lector y no sobrevive al cambio de sesión', async t => {
  const { register, broker, hidden, views, changes } = setup(t);
  let next = '1';
  register(() => next);
  await broker.read(other, uri);
  next = '2';
  changes.fire(target);
  changes.fire(target);
  await new Promise(resolve => setTimeout(resolve, 55));
  assert.deepEqual(hidden.map(item => [item.id, item.document.content]), [[other, '2']]);
  assert.deepEqual(views, []);
  broker.release(owner);
  assert.equal(hidden[1].document, undefined);
  await assert.rejects(broker.read(other, uri));
});

test('ignora respuestas antiguas, respeta el foco y las pestañas cerradas o de otra sesión', () => {
  const source = { id: 'local', path: '/a.md', content: 'edición sin guardar', isUnsaved: true };
  const message = { key: 2, owner, action: 'open', name: 'informe.md', content: 'A', revision: 1 };
  const open = virtualTabs([source], source.id, uri, message, true);
  assert.equal(open.activeTabId, 'local');
  const tab = open.openTabs[1];
  assert.equal(tab.language, 'markdown');
  tab.pinned = true;
  const change = { ...message, action: 'change', content: 'B', revision: 2 };
  const next = virtualTabs(open.openTabs, 'local', uri, change, false);
  assert.equal(next.activeTabId, 'local');
  assert.equal(next.openTabs[1].pinned, true);
  assert.equal(next.openTabs[1].content, 'B');
  assert.equal(virtualTabs(next.openTabs, 'local', uri, message, false), undefined);
  const close = { ...change, action: 'close' };
  assert.equal(virtualTabs(next.openTabs, tab.id, uri, { ...close, key: 1 }, true), undefined);
  const closed = virtualTabs(next.openTabs, tab.id, uri, close, true);
  assert.deepEqual(closed, { openTabs: [source], activeTabId: 'local' });
  assert.equal(virtualTabs(closed.openTabs, 'local', uri, change, false), undefined);
});
