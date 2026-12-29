'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { browserPackage, readBrowserEntry } = require('../../dist-electron/extensions/infrastructure/hosts/browser-package.js');
const { createExtensionContext } = require('../../dist-electron/extension-host/extension-context.js');
const { AsyncLocalStorage } = require('../../dist-electron/web-host/scope.js');

function source(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-browser-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'browser');
  fs.mkdirSync(dir);
  return { id: 'tests.web', target: 'web', dir, version: '1.0.0', main: './extension',
    extensionMode: 'test', globalStoragePath: path.join(root, 'global'), workspaceStoragePath: path.join(root, 'project') };
}

test('el Worker recibe únicamente el archivo JS de navegador dentro del paquete', t => {
  const input = source(t);
  const script = path.join(input.dir, 'extension.js');
  fs.writeFileSync(script, 'exports.activate = () => {};');
  assert.deepEqual(readBrowserEntry(input), fs.readFileSync(script));
  fs.writeFileSync(path.join(input.dir, '../outside.js'), 'outside');
  fs.writeFileSync(path.join(input.dir, 'package.json'), '{}');
  assert.throws(() => readBrowserEntry({ ...input, target: 'node' }), /navegador/);
  for (const main of [null, '../outside.js', 'package.json', './none.js']) {
    assert.throws(() => readBrowserEntry({ ...input, main }), /entrada browser/);
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync('../outside.js', path.join(input.dir, 'link.js'));
    assert.throws(() => readBrowserEntry({ ...input, main: 'link.js' }), /entrada browser/);
  }
  fs.truncateSync(script, 32 * 1024 * 1024 + 1);
  assert.throws(() => readBrowserEntry(input), /32 MiB/);
});

test('la interfaz web comprueba el propietario y deniega capacidades de procesos', async t => {
  const input = source(t);
  const adapter = browserPackage(input, {});
  const send = (method, extensionId = input.id) => adapter.request({ method, extensionId }, async () => 'ok');
  assert.equal(await send('workspace.fs.readFile'), 'ok');
  await assert.rejects(send('workspace.fs.readFile', 'another'), /Identidad/);
  for (const method of ['features.terminal', 'features.debug', 'features.tasks', 'features.webviews',
    'features.webviews.prepare', 'future.desktop', 'workspace.fs.newOperation']) {
    await assert.rejects(send(method), { code: 'UNSUPPORTED_API' });
  }
});

test('el estado se limita por ámbito, ruta y tamaño y se restaura al iniciar otra generación', async t => {
  const input = source(t);
  const adapter = browserPackage(input, {});
  const write = (scope, state) => adapter.request({
    extensionId: input.id, method: 'storage.memento', payload: { scope, state, dir: input.dir },
  }, () => assert.fail());
  await write('global', { name: 'global' });
  await write('workspace', { name: 'local' });
  await assert.rejects(write('other', {}), /Ámbito/);
  for (const state of [null, [], 'texto', { name: 'á'.repeat(550000) }])
    await assert.rejects(write('global', state), { code: 'INVALID_PAYLOAD' });
  assert.deepEqual(fs.readdirSync(input.dir), []);
  const updated = browserPackage(input, {}).initialize({ extensions: [] }).extensions[0];
  assert.equal(updated.main, 'bundle.js');
  assert.deepEqual(updated.mementos, { global: { name: 'global' }, workspace: { name: 'local' } });
});

test('un fallo de almacenamiento diferido conserva la última escritura válida', async t => {
  const pending = [];
  const context = createExtensionContext({
    descriptor: source(t), joinPath: path.join,
    store: { read: () => ({ n: 1 }), write: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) },
  });
  const first = context.globalState.update('n', 2);
  const second = context.globalState.update('n', 3);
  pending.shift().resolve();
  await first;
  assert.equal(context.globalState.get('n'), 3);
  pending.shift().reject(new Error('error de prueba'));
  await assert.rejects(second, /error de prueba/);
  assert.equal(context.globalState.get('n'), 2);
});

test('los diálogos simultáneos del Worker no se atribuyen a una solicitud arbitraria', async () => {
  const owner = new AsyncLocalStorage();
  await owner.run('tests.web', async () => {});
  assert.equal(owner.getStore(), 'tests.web');
  assert.throws(() => owner.run('forge.other', () => {}), /sola extensión/);
  const timeout = new AsyncLocalStorage();
  let end;
  const one = timeout.run(1, () => new Promise(done => { end = done; }));
  assert.equal(timeout.getStore(), 1);
  await timeout.run(2, async () => {
    assert.equal(timeout.getStore(), 2);
    await Promise.resolve();
    assert.equal(timeout.getStore(), undefined);
  });
  assert.equal(timeout.getStore(), 1);
  end();
  await one;
  assert.equal(timeout.getStore(), undefined);
});
