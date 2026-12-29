'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { MemoryFiles } = require('../fixtures/extensions/host/memory-files/bundle');
const { mountAddress, mountChild, isVirtualBytes, namedEntries, fileStat, mountLimits } =
  require('../../dist-electron/extensions/domain/virtual-files');
const { MountService } = require('../../dist-electron/extensions/application/virtual-fs/service');
const { HostVirtualFiles, VirtualFolders } = require('../../dist-electron/extension-host/virtual-fs/folders');
const { findVirtualFiles } = require('../../dist-electron/extension-host/virtual-fs/queries');
const { resourcePath, resourceUri } = require('../../dist-electron/extension-host/vscode-api/resource-uri');
const { HostWorkspaceFiles, RelativePattern } = require('../../dist-electron/extension-host/vscode-api/workspace-files');
const api = {
  ...require('../../dist-electron/extension-host/vscode-api/primitives'),
  ...require('../../dist-electron/extension-host/vscode-api/enums'),
  ...require('../../dist-electron/extension-host/vscode-api/workspace-fs'),
};

const owner = 'acme.memory', reader = 'acme.reader';
const root = 'memlab:/proyecto', file = root + '/saludo.txt', outside = 'memlab:/secreto.txt';
const denied = { code: 'NoPermissions' };

function fixture(t, options = {}) {
  const provider = new MemoryFiles(api);
  let trusted = true, registration;
  const requests = [], activations = [], notices = [];
  const ports = {
    send: async (id, name, msg) => { assert.equal(name, 'mounts'); return service.update(id, msg); },
    warn: () => {},
  };
  const worker = new HostVirtualFiles(ports, true);
  const node = new HostVirtualFiles(ports, true);
  const register = () => {
    registration = worker.workspace(owner).registerFileSystemProvider('memlab', provider,
      { isCaseSensitive: options.sensitive ?? true, isReadonly: options.readonly });
  };
  const service = new MountService({
    trusted: () => trusted, changed: () => {}, occupied: () => options.occupied,
    activate: async (id, event) => { activations.push([id, event]); await worker.listen(owner); register(); },
    send: async (id, event) => {
      requests.push([id, event]);
      return (id === owner ? worker : node).accept(id, event);
    },
  }, options.open || (() => false));
  const record = (id, supported = 'supported') => ({ id,
    activationEvents: id === owner ? ['onFileSystem:memlab', 'onFileSystem:file', 'onFileSystem:memlab'] : [],
    capabilities: { virtualWorkspaces: { supported } } });
  service.begin([record(owner), record(reader, 'limited'), record('acme.unsupported', 'unsupported')]);
  node.bind(reader, data => notices.push(data));
  const mount = async (writable = false, uri = root) => {
    await node.listen(reader);
    return service.request({ action: 'mount', owner, uri, writable });
  };
  const fs = api.createFileSystemApi((operation, payload) => service.handle(reader, operation, payload),
    scheme => node.writable(reader, scheme));
  const search = { folders: () => node.folders(reader), list: uri => fs.readDirectory(uri) };
  t.after(() => { worker.release(); node.release(); service.begin([]); });
  return { service, worker, node, fs, search, mount, requests, activations, notices, provider, register,
    unregister: () => registration.dispose(), revoke: () => { trusted = false; } };
}

test('solo admite URI jerárquicas canónicas sin ambigüedad de autoridad o separadores', () => {
  for (const uri of ['file:///etc', 'ssh://host/root', 'c:/path', 'http://url/path', 'forge-worker:/foo', 'data:/file',
    'memlab:opaque', 'memlab:/../a', 'memlab:/%2e%2e', 'memlab:/foo%2F..', 'memlab:/%255c', 'memlab:/a\\b',
    'memlab:/a//b', 'memlab:/x?y', 'memlab:/%00', 'memlab:/a#b', 'memlab:/%ef', 'memlab://name@host/file',
    'memlab://host%2Fextra/sub', 'memlab:/' + 'a'.repeat(256), 'memlab:/' + 'a/'.repeat(65)]) {
    assert.equal(mountAddress(uri), undefined, uri);
  }
  for (const value of ['memlab:/', 'memlab://host:48/', 'memlab:///año #1'.replace('#', '%23'), 'memlab:/d/%25']) {
    const address = mountAddress(value);
    assert.equal(resourcePath(resourceUri(address.uri)), address.uri);
    assert.deepEqual(mountAddress(address.uri), address);
  }
  assert.equal(mountChild(root, 'año #1'), root + '/a%C3%B1o%20%231');
  assert.equal(mountChild(root, '..'), undefined);
});

test('límites para respuestas de directorios, permisos, tipo y datos binarios', () => {
  const stat = { type: 1, size: 12, ctime: 0, mtime: 0 };
  assert.deepEqual(fileStat(stat, true), { ...stat, permissions: 1 });
  for (const update of [{ type: 65 }, { size: -1 }, { size: 4.5 }, { ctime: Infinity }])
    assert.equal(fileStat({ ...stat, ...update }), undefined);
  assert.equal(namedEntries([['a', 1], ['A', 2]], false), undefined);
  assert.equal(namedEntries([['a', 1], ['A', 2]], true).length, 2);
  for (const entry of [['..', 1], ['foo/bar', 1], ['a', 66], ['\u202etest', 1]]) assert.equal(namedEntries([entry], true), undefined);
  assert.equal(namedEntries(Array(mountLimits.entries + 1).fill(['a', 1]), true), undefined);
  for (const invalid of [null, 'abc', 'abcd=xx=', '!!!?', '====', Buffer.alloc(mountLimits.size + 1).toString('base64')])
    assert.equal(isVirtualBytes(invalid), false);
  for (const valid of ['', 'AA==', 'Zm9v', Buffer.alloc(mountLimits.size).toString('base64')]) assert.equal(isVirtualBytes(valid), true);
});

test('activación bajo demanda, carpetas estables, observación y revocación por propietario', async t => {
  const { service, mount, node, activations, notices, provider, unregister } = fixture(t);
  assert.deepEqual(service.snapshot().available, [{ owner, scheme: 'memlab' }]);
  await assert.rejects(service.mount(reader, root, false));
  assert.deepEqual(activations, []);
  const mounted = await mount();
  assert.deepEqual(activations, [[owner, 'onFileSystem:memlab']]);
  assert.equal(provider.count, 1);
  assert.equal(node.writable(reader, 'memlab'), false);
  assert.equal(node.folders(reader).length, 1);
  assert.equal(service.update('acme.unsupported', { action: 'listen' }), false);
  await assert.rejects(service.handle('acme.unsupported', 'stat', { uri: file }), denied);
  await assert.rejects(service.handle(reader, 'stat', { uri: outside }), denied);
  const folders = new VirtualFolders();
  const first = folders.change(node.folders(reader)).added[0];
  assert.equal(first.index, 1);
  assert.equal(folders.find(file).folder, first);
  assert.equal(folders.find(file).relative, 'saludo.txt');
  assert.equal(folders.find(root + '-otro'), undefined);
  assert.deepEqual(folders.change(node.folders(reader)), { added: [], removed: [] });
  await assert.rejects(mount(false, root + '/datos'), /solapa/);
  await assert.rejects(mount(false, 'memlab:/'), /solapa/);
  assert.equal(provider.count, 1);
  unregister();
  assert.equal(provider.count, 0);
  assert.deepEqual(notices.at(-1).folders, []);
  await assert.rejects(service.request({ action: 'read', key: mounted.key, uri: file }));
});

test('solo lectura prevalece frente al autor, el lector y el editor', async t => {
  const { mount, service, fs, provider } = fixture(t);
  const { key } = await mount();
  assert.equal(fs.isWritableFileSystem('memlab'), false);
  assert.equal((await fs.stat(file)).permissions, 1);
  assert.equal((await service.request({ action: 'read', key, uri: file })).writable, false);
  await assert.rejects(service.request({ action: 'save', key, uri: file, expected: 'hola en memoria', content: 'x' }), denied);
  for (const id of [owner, reader]) for (const operation of ['writeFile', 'delete', 'rename', 'createDirectory', 'copy'])
    await assert.rejects(service.handle(id, operation, { uri: file, content: '', target: root + '/nuevo' }), denied);
  assert.equal(provider.clock, 1000);
});

test('bytes de ida y vuelta, nombres Unicode, archivos protegidos y cruces de raíces', async t => {
  const { fs, mount, service } = fixture(t);
  const { key } = await mount(true);
  assert.equal(fs.isWritableFileSystem('memlab'), true);
  const item = api.Uri.joinPath(resourceUri(root), 'datos', 'año #1.txt');
  assert.equal(new TextDecoder().decode(await fs.readFile(item)), 'café');
  await fs.createDirectory(root + '/nuevo');
  const binary = root + '/nuevo/uno';
  await fs.writeFile(binary, Uint8Array.of(0, 255, 128, 1));
  const bytes = await fs.readFile(binary);
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual([...bytes], [0, 255, 128, 1]);
  await assert.rejects(service.request({ action: 'read', key, uri: binary }), /UTF-8/);
  await fs.copy(binary, binary + '2');
  await fs.rename(binary, binary + '1');
  assert.deepEqual((await fs.readDirectory(root + '/nuevo')).sort(), [['uno1', 1], ['uno2', 1]]);
  await fs.delete(binary + '2');
  await assert.rejects(fs.readFile(binary + '2'), { code: 'FileNotFound' });
  await assert.rejects(fs.writeFile(root + '/bloqueado.txt', Uint8Array.of(1)), denied);
  await assert.rejects(fs.delete(root, { recursive: true }), denied);
  for (const uri of [outside, '/tmp/local', 'ssh://example/foo', root, 'memlab://host/proyecto/otro'])
    await assert.rejects(fs.rename(file, uri, { overwrite: true }), denied);
  assert.equal(service.handles({ uri: '/native', target: file }), true);
  assert.equal(service.handles({ uri: 'ssh://host/folder' }), false);
});

test('dos guardados concurrentes no sobrescriben la versión que ganó y la eliminación exige confirmación', async t => {
  const { mount, service, fs } = fixture(t);
  const { key } = await mount(true);
  const save = (content, expected = 'hola en memoria') => service.request({ key, uri: file, action: 'save', content, expected });
  assert.deepEqual(await Promise.all([save('primero'), save('segundo')]), [
    { saved: true }, { saved: false, disk: 'primero' },
  ]);
  assert.deepEqual(await save('segundo', 'primero'), { saved: true });
  await fs.delete(file);
  assert.deepEqual(await save('tercero', 'segundo'), { saved: false, disk: null });
  assert.deepEqual(await save('tercero', null), { saved: true });
  assert.equal((await service.document(reader, file)).content, 'tercero');
  await assert.rejects(save('x\0y', 'tercero'), /UTF-8/);
});

test('una lectura en vuelo y una escritura en cola pierden su permiso al volver a montar', async t => {
  const { mount, service, provider } = fixture(t);
  const { key } = await mount(true);
  const read = provider.readFile.bind(provider);
  const entered = Promise.withResolvers();
  const pause = Promise.withResolvers();
  provider.readFile = async uri => { entered.resolve(); await pause.promise; return read(uri); };
  const save = text => service.request({ action: 'save', key, uri: file, expected: 'hola en memoria', content: text });
  const p1 = save('uno'), p2 = save('dos');
  await entered.promise;
  assert.equal(await service.request({ action: 'unmount', key }), true);
  const next = await mount(true);
  assert.notEqual(next.key, key);
  pause.resolve();
  await Promise.all([p1, p2].map(task => assert.rejects(task, { code: 'Unavailable' })));
  assert.equal(provider.clock, 1000);
  await assert.rejects(service.request({ action: 'read', key, uri: file }), denied);
  assert.equal((await service.request({ action: 'read', key: next.key, uri: file })).content, 'hola en memoria');
});

test('revocar confianza, retirar el Worker y ocupar el esquema cierran el acceso', async t => {
  const blocked = fixture(t, { occupied: true });
  assert.equal(blocked.service.snapshot().available.length, 0);
  assert.equal(blocked.service.update(owner, { action: 'register', id: 1, scheme: 'memlab' }), false);
  const readonly = fixture(t, { readonly: true });
  await assert.rejects(readonly.mount(true), /lectura/);
  const broken = fixture(t);
  await broken.mount();
  broken.service.release(owner);
  assert.equal(broken.node.folders(reader).length, 0);
  const { service, mount, revoke, fs } = fixture(t);
  await mount(true);
  revoke();
  assert.deepEqual(service.snapshot().available, []);
  assert.deepEqual(service.snapshot().folders, []);
  await assert.rejects(fs.readFile(file), denied);
  assert.equal(service.update(owner, { action: 'listen' }), false);
});

test('no desconecta archivos sucios ni borra carpetas con editores abiertos', async t => {
  const { service, mount, fs } = fixture(t, { open: uri => file.startsWith(uri) });
  const { key } = await mount(true);
  await assert.rejects(service.request({ action: 'unmount', key }), /Guarda/);
  await assert.rejects(fs.rename(file, file + 'x'), /Cierra/);
  await assert.rejects(fs.delete(file), /Cierra/);
  await assert.rejects(fs.copy(root + '/bloqueado.txt', file), denied);
  assert.equal(service.snapshot().folders.length, 1);
});

test('las operaciones del explorador protegen nombres, ocupación y cambios de propietario', async t => {
  const { service, mount } = fixture(t, { sensitive: false });
  const { key } = await mount(true);
  await assert.rejects(mount(true, 'memlab:/PROYECTO/datos'), /solapa/);
  const create = name => service.request({ key, action: 'create', uri: root, directory: false, name });
  await assert.rejects(create('../nueva'), /inválido/);
  await assert.rejects(create('saludo.txt'), { code: 'FileExists' });
  const uri = await create('nueva');
  const renamed = await service.request({ key, action: 'rename', uri, name: 'nueva 2' });
  assert.equal(renamed, root + '/nueva%202');
  assert.equal(await service.request({ key, action: 'delete', uri: renamed }), true);
  assert.equal(service.update(reader, { action: 'dispose', id: 1 }), false);
  assert.equal(service.update(reader, { action: 'register', scheme: 'memlab', id: 2 }), false);
});

test('búsquedas y watchers del host recorren las raíces visibles y conservan la autoridad', async t => {
  const { search, mount, fs, node, provider } = fixture(t);
  await mount(true);
  const native = [];
  const files = new HostWorkspaceFiles({ virtual: search, request: async (op, payload) => {
    native.push(op);
    return { uris: ['/tmp/otro.txt'] };
  }, warn: assert.fail });
  t.after(() => files.dispose());
  const pattern = new RelativePattern(resourceUri(root), '**/*.txt');
  assert.equal((await files.findFiles(pattern, null, 2)).length, 2);
  assert.deepEqual((await files.findFiles(pattern, 'datos/**')).map(resourcePath).sort(), [root + '/bloqueado.txt', file]);
  const watcher = files.createFileSystemWatcher(pattern);
  const created = [], removed = [];
  watcher.onDidCreate(uri => created.push(resourcePath(uri)));
  watcher.onDidDelete(uri => removed.push(resourcePath(uri)));
  node.bind(reader, state => files.virtualChanges(state.changes || []));
  await fs.writeFile(root + '/nuevo.txt', Uint8Array.of(1));
  provider.emit(resourceUri(outside), 2);
  await delay(45);
  await fs.delete(root + '/nuevo.txt');
  await delay(45);
  assert.deepEqual(created, [root + '/nuevo.txt']);
  assert.deepEqual(removed, created);
  watcher.dispose();
  assert.deepEqual(native, []);
  const paths = (await files.findFiles('**/*.txt')).map(resourcePath);
  assert.ok(paths.includes('/tmp/otro.txt') && paths.includes(file));
  assert.equal(paths.length, 4);
  await assert.rejects(findVirtualFiles(search, '**/*', null, 1, () => true), { name: 'Canceled' });
  await assert.rejects(files.findFiles(new RelativePattern(resourceUri('memlab://otro/'), '**/*')), denied);
});

test('rechaza una respuesta inventada del proveedor y no la transforma en un mensaje de error de la interfaz', async t => {
  const { mount, fs, provider } = fixture(t);
  await mount();
  provider.readFile = async () => { throw { code: '__proto__', message: 'detalle privado' }; };
  await assert.rejects(fs.readFile(file), error => error.code === 'Unavailable' && !error.message.includes('privado'));
  provider.readDirectory = () => [['../../fuera', 1]];
  await assert.rejects(fs.readDirectory(root), { code: 'Unavailable' });
  provider.stat = () => ({ type: 65, size: 1, ctime: 1, mtime: 1 });
  await assert.rejects(fs.stat(file), { code: 'Unavailable' });
});

test('los esquemas internos con guion bajo conservan el nombre y las barreras de montaje', () => {
  const internal = '_review_files:/diff/abc';
  assert.equal(mountAddress(internal).uri, internal);
  assert.equal(resourceUri(internal).scheme, '_review_files');
  assert.equal(resourcePath(resourceUri(internal)), internal);
  for (const invalid of ['_review_files:/../etc', '_review_files:/%2Ftmp', '_review_files:/a?q', 'file:/etc'])
    assert.equal(mountAddress(invalid), undefined);
});
