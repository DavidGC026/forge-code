'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { setImmediate: tick } = require('node:timers/promises');
const { HostWebviews } = require('../../dist-electron/extension-host/webviews.js');
const { TextDocument } = require('../../dist-electron/extension-host/vscode-api/text-document.js');
const { Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { WebviewService } = require('../../dist-electron/extensions/application/webview-service.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { effectiveActivationEvents, parseActivationEvent } = require('../../dist-electron/extensions/domain/activation-events.js');
const { readCustomEditors, matchesEditor } = require('../../dist-electron/extensions/domain/custom-editors.js');

const dir = path.resolve(__dirname, '../fixtures/extensions/host/custom');
const manifest = new VscodeManifestReader().read(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const owner = manifest.id;
const record = decodeInstalledExtensionRecord(owner, { ...manifest, dir });
const type = 'forge.note', readonly = 'forge.bytes';

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-custom-'));
  const workspace = path.join(root, 'project');
  fs.mkdirSync(workspace);
  const file = path.join(workspace, 'idea.ficha'), binary = path.join(workspace, 'datos.muestra');
  fs.writeFileSync(file, 'disco');
  fs.writeFileSync(binary, Buffer.from([0, 250]));
  const document = new TextDocument({ uri: file, version: 7, languageId: 'plaintext', content: 'memoria', isDirty: true });
  const state = { trusted: true, show: true };
  const events = [];
  const service = new WebviewService({
    trusted: () => state.trusted, workspace: () => workspace, changed() {}, client: () => 9,
    fs: {
      readFile: file => fs.promises.readFile(file),
      stat: async file => { const stat = await fs.promises.stat(file); return { size: stat.size, type: stat.isFile() ? 1 : 2 }; },
    },
    authorise: (_, file) => fs.promises.realpath(file),
    show: async (client, resource) => { events.push([client, resource]); return state.show; },
    activate: async (id, event) => events.push([id, event]),
    send: async (id, event) => host.accept(id, event),
  });
  const host = new HostWebviews({
    send: async (id, method, update) => {
      if (method === 'webviews.prepare') return service.resolver.prepare(id, update.token);
      if (method === 'webviews.open') return service.openWith(id, update);
      assert.equal(method, 'webviews');
      return service.update(id, update);
    },
    document: target => target === file ? document : undefined, warn: assert.fail,
  }, true);
  service.begin([record]);
  const api = host.api(owner);
  const open = (resource = file, viewType = type) => service.resolver.custom(4, owner, { type: viewType, file: resource });
  t.after(() => { service.begin([]); host.release(); fs.rmSync(root, { recursive: true, force: true }); });
  return { service, state, api, host, file, binary, document, open, root, events, workspace };
}

test('customEditors normaliza, persiste y activa por tipo, sin aceptar selectores inválidos', () => {
  assert.equal(manifest.customEditors.length, 2);
  assert.deepEqual(record.customEditors, manifest.customEditors);
  assert.equal(record.customEditors[1].priority, 'option');
  assert.equal(matchesEditor(record.customEditors[0], 'docs/EJEMPLO.FICHA'), true);
  assert.ok(effectiveActivationEvents(record).includes('onCustomEditor:forge.note'));
  assert.deepEqual(parseActivationEvent('onCustomEditor:forge.bytes'), { kind: 'customEditor', type: readonly });
  const entry = { viewType: type, displayName: 'Vista', selector: [{ filenamePattern: 'src/*.{txt,md}' }] };
  const filtered = readCustomEditors([null, { ...entry, viewType: 'default' }, entry, entry,
    { ...entry, viewType: 'other', selector: [{ filenamePattern: '../*.txt' }] }]);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].priority, 'default');
  assert.equal(matchesEditor(filtered[0], 'src/uno.md'), true);
  assert.equal(matchesEditor(filtered[0], 'otro/uno.md'), false);
});

test('texto personalizado recibe el documento con sus cambios, reutiliza el panel y revoca el registro', async t => {
  const { open, api, service, events, document, file } = setup(t);
  let current, disposed = 0;
  const provider = api.registerCustomEditorProvider(type, {
    resolveCustomTextEditor(doc, panel) {
      assert.equal(doc, document);
      assert.equal(doc.getText(), 'memoria');
      current = panel;
      panel.onDidDispose(() => disposed++);
      panel.webview.html = '<main></main>';
    },
  });
  assert.throws(() => api.registerCustomEditorProvider(type, { resolveCustomTextEditor() {} }), /único/);
  assert.equal(await open(), true);
  assert.equal(await open(), true);
  assert.deepEqual(events, [[owner, 'onCustomEditor:forge.note'], [4, file]]);
  const panels = service.snapshot(4).panels;
  assert.equal(panels.length, 1);
  assert.equal(current.viewType, type);
  assert.deepEqual(panels[0].editor, { file, displayName: 'Ficha de texto', mode: 'text' });
  provider.dispose();
  await tick();
  assert.equal(disposed, 1);
  assert.equal(service.snapshot(4).panels.length, 0);
  assert.equal(document.isClosed, false);
});

test('el proveedor de solo lectura recibe la URI e invalida su documento una sola vez por cierre', async t => {
  const { api, service, binary, host, events } = setup(t);
  let disposed = 0, cancellation = 0;
  const handle = api.registerCustomEditorProvider(readonly, {
    openCustomDocument(uri, ctx, token) {
      assert.equal(uri.toString(), Uri.file(binary).toString());
      assert.equal(ctx.backupId, undefined);
      token.onCancellationRequested(() => cancellation++);
      return { uri, dispose() { disposed++; } };
    },
    resolveCustomEditor(doc, panel) { panel.webview.html = doc.uri.path; },
  });
  await host.custom.openWith(owner, [Uri.file(binary), readonly]);
  const [panel] = service.snapshot(9).panels;
  assert.equal(panel.editor.mode, 'readonly');
  assert.deepEqual(events, [[owner, 'onCustomEditor:forge.bytes']]);
  service.request(9, { action: 'close', key: panel.key }, 0, 0);
  handle.dispose();
  assert.equal(cancellation, 1);
  assert.equal(disposed, 1);
  await assert.rejects(host.custom.openWith(owner, [Uri.parse('https://example.org'), readonly]), /local/);
  assert.throws(() => api.registerCustomEditorProvider(readonly, {
    openCustomDocument() {}, resolveCustomEditor() {}, onDidChangeCustomDocument() {},
  }), /solo lectura/);
});

test('sin permiso, con archivos binarios o con rutas externas no se crea un documento de texto', async t => {
  const { api, open, file, binary, root, workspace, service, state } = setup(t);
  let calls = 0;
  api.registerCustomEditorProvider(type, { resolveCustomTextEditor() { calls++; } });
  assert.equal(await open(binary), false);
  assert.equal(await service.resolver.custom(4, 'other.owner', { file, type }), false);
  assert.equal(service.resolver.choices(file).length, 2);
  state.trusted = false;
  assert.deepEqual(service.resolver.choices(file), []);
  assert.equal(await open(), false);
  state.trusted = true;
  state.show = false;
  assert.equal(await open(), false);
  state.show = true;
  const outside = path.join(root, 'externo.ficha');
  fs.writeFileSync(outside, 'fuera');
  assert.equal(await open(outside), false);
  if (process.platform !== 'win32') {
    const link = path.join(workspace, 'enlace.ficha');
    fs.symlinkSync(outside, link);
    assert.equal(await open(link), false);
  }
  fs.writeFileSync(file, Buffer.from([255]));
  assert.equal(await open(), false);
  fs.writeFileSync(file, Buffer.from([65, 0, 66]));
  assert.equal(await open(), false);
  assert.equal(calls, 0);
  assert.equal(service.snapshot(4).panels.length, 0);
});

test('se restaura el editor con selector vigente y se vuelve a comprobar el archivo', async t => {
  const { service, api, open, file } = setup(t);
  let count = 0;
  api.registerCustomEditorProvider(type, { resolveCustomTextEditor() { count++; } });
  assert.equal(await open(), true);
  service.begin([]);
  service.begin([record]);
  await service.restore(4);
  assert.equal(count, 2);
  service.disconnect(4);
  fs.unlinkSync(file);
  await service.restore(4);
  assert.equal(count, 2);
  assert.deepEqual(service.snapshot(4).panels, []);
});
