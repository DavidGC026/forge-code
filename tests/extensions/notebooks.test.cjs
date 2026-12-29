'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: tick } = require('node:timers/promises');
const { HostNotebooks } = require('../../dist-electron/extension-host/notebooks/host.js');
const { NotebookRegistry } = require('../../dist-electron/extension-host/notebook-registry.js');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const api = require('../../dist-electron/extension-host/vscode-api/notebook-types.js');
const { Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { NotebookService } = require('../../dist-electron/extensions/application/notebooks/service.js');
const { parseBook, encodeBook } = require('../../dist-electron/extensions/domain/notebook-data.js');
const { matchesNotebook, readNotebookRenderers, readNotebooks } = require('../../dist-electron/extensions/domain/notebooks.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { effectiveActivationEvents, parseActivationEvent } = require('../../dist-electron/extensions/domain/activation-events.js');
const dir = path.resolve(__dirname, '../fixtures/extensions/host/notebook');
const { serializer, sample, decode } = require(path.join(dir, 'serializer.js'));
const manifest = new VscodeManifestReader().read(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const owner = manifest.id, type = 'forge.folio';
const record = decodeInstalledExtensionRecord(owner, { ...manifest, dir });

function setup(t, options = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-folio-'));
  const root = path.join(parent, 'project'), file = path.join(root, 'sesión.folio');
  fs.mkdirSync(root);
  fs.writeFileSync(file, sample());
  const surfaces = [];
  const active = [], log = [], stored = new Map(), state = { trusted: true };
  const documents = new DocumentRegistry(), registry = new NotebookRegistry(documents);
  const service = new NotebookService({
    mount(options) {
      const state = { options, posts: [], disposed: false };
      surfaces.push(state);
      return {
        post: message => state.posts.push(JSON.parse(message)),
        layout: bounds => { state.bounds = bounds; }, focus() {}, dispose() { state.disposed = true; },
      };
    },
    fs: {
      readFile: target => fs.promises.readFile(target), realpath: target => fs.promises.realpath(target),
      stat: async target => { const stat = await fs.promises.stat(target); return { type: stat.isFile() ? 1 : 2, size: stat.size }; },
    },
    authorise: async (id, target, mode) => {
      log.push([id, mode]);
      if (state.readonly && mode === 'write') throw new Error('Solo lectura');
      return fs.existsSync(target) ? fs.promises.realpath(target) : target;
    },
    repository: {
      read: key => new Map(stored.get(key)), write: (key, entries) => stored.set(key, new Map(entries)),
    },
    client: () => 1, ready: () => root, trusted: () => state.trusted, workspace: () => root, changed() {},
    send: (id, event) => host.accept(id, structuredClone(event)), activate: async (...args) => active.push(args),
  });
  const host = new HostNotebooks({
    send: async (id, method, update) => { assert.equal(method, 'notebooks'); return service.update(id, update); },
  }, registry);
  const codec = serializer(api);
  const start = () => {
    service.begin([record, { id: 'other', dir: dir + '-other', activationEvents: [] }]);
    return host.workspace(owner).registerNotebookSerializer(type, codec, options);
  };
  const registration = start();
  const open = (target = file, client = 1) => service.open(client, { owner, type, file: target });
  const snapshot = () => service.snapshot(1).books[0];
  const request = (action, extra) => service.request(1, { key: snapshot().key, action, ...extra });
  const edit = value => {
    const data = parseBook(snapshot().content);
    data.cells[1].value = value;
    return encodeBook(data);
  };
  t.after(() => { host.release(); service.begin([]); fs.rmSync(parent, { recursive: true, force: true }); });
  return { parent, root, file, documents, registry, codec, registration, start, open, service, state,
    surfaces, active, log, stored, snapshot, request, edit, host };
}

test('notebooks filtra los patrones, valida los módulos de salida y activa por tipo', () => {
  assert.deepEqual(record.notebooks, manifest.notebooks);
  assert.equal(record.notebooks.length, 1);
  assert.equal(matchesNotebook(record.notebooks[0], 'dir/UNO.FOLIO'), true);
  assert.equal(matchesNotebook(record.notebooks[0], 'dir/borrador2.folio'), false);
  assert.equal(readNotebooks([{ ...record.notebooks[0], selector: [{ filenamePattern: '../*' }] }]).length, 0);
  assert.ok(effectiveActivationEvents(record).includes('onNotebook:' + type));
  assert.deepEqual(parseActivationEvent('onNotebook:' + type), { kind: 'notebook', type });
  const entry = { id: 'a', entrypoint: './lib/view.js', mimeTypes: ['text/x-foo', 'invalid'], displayName: 'Uno' };
  assert.deepEqual(readNotebookRenderers([null, { ...entry, entrypoint: '../x.js' }, entry, entry]),
    [{ ...entry, entrypoint: 'lib/view.js', mimeTypes: ['text/x-foo'], requiresMessaging: 'never' }]);
});

test('un cuaderno pertenece a una ventana y conserva sus documentos al mover las celdas', async t => {
  const { file, active, open, snapshot, request, service, registry, documents, host } = setup(t);
  const results = await Promise.all([open(), open()]);
  assert.ok(results[0].ok);
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(active, [[owner, 'onNotebook:' + type]]);
  const { key, content } = snapshot();
  assert.equal((await open(file, 2)).ok, false);
  assert.deepEqual(service.snapshot(2).books, []);
  assert.equal((await service.request(2, { key, action: 'close' })).ok, false);
  assert.equal((await service.update('other', { key, action: 'show' })).ok, false);
  const book = registry.all[0], cell = book.cellAt(1), doc = cell.document;
  const data = parseBook(content);
  data.cells.reverse();
  data.cells[0].value = '42';
  assert.ok((await request('edit', { content: encodeBook(data) })).ok);
  assert.equal(book.isDirty, true);
  assert.equal(book.cellAt(0), cell);
  assert.equal(cell.document, doc);
  assert.equal(doc.getText(), '42');
  assert.equal(cell.index, 0);
  await request('show');
  await request('select', { index: 1 });
  assert.equal(host.editors.active.selection.start, 1);
  assert.equal((await request('select', { index: 2 })).ok, false);
  assert.ok((await request('close')).ok);
  assert.equal(book.isClosed, true);
  assert.equal(doc.isClosed, true);
  assert.deepEqual(documents.textDocuments, []);
  assert.equal(host.editors.active, undefined);
});

test('openNotebookDocument espera showNotebookDocument y save usa el serializador con opciones transitorias', async t => {
  const { file, registry, host, service, snapshot, request, log } = setup(t, {
    transientOutputs: true, transientCellMetadata: { line: true }, transientDocumentMetadata: { title: true },
  });
  const workspace = registry.api(owner), window = host.editors.api(owner);
  const book = await workspace.openNotebookDocument(Uri.file(file));
  assert.deepEqual(service.snapshot(1).books, []);
  assert.equal((await window.showNotebookDocument(book)).notebook, book);
  const data = parseBook(snapshot().content);
  data.cells[1].value = 'x';
  data.cells[1].outputs = [{ items: [{ mime: 'text/plain', base64: 'eA==' }] }];
  assert.ok((await request('edit', { content: encodeBook(data) })).ok);
  let saves = 0;
  workspace.onDidSaveNotebookDocument(() => saves++);
  assert.equal(await book.save(), true);
  assert.equal(saves, 1);
  assert.equal(book.isDirty, false);
  assert.equal(snapshot().dirty, false);
  const result = decode(fs.readFileSync(file));
  assert.equal(result.cells[1].value, 'x');
  assert.deepEqual(result.cells[1].outputs, []);
  assert.equal(result.cells[1].metadata.line, undefined);
  assert.equal(result.metadata.title, undefined);
  assert.equal(book.cellAt(1).outputs.length, 1);
  assert.ok(log.some(([id, mode]) => owner === id && mode === 'write'));
});

test('el guardado compara bytes y vuelve a preguntar si el disco cambia entre decisiones', async t => {
  const { open, edit, request, file, snapshot, registry } = setup(t);
  await open();
  const content = edit('mío');
  fs.writeFileSync(file, sample('externo'));
  const first = await request('save', { content });
  assert.ok(!first.ok && first.conflict && !first.missing);
  assert.equal(snapshot().dirty, true);
  fs.writeFileSync(file, sample('más reciente'));
  const second = await request('save', { content, overwrite: first.conflict });
  assert.ok(!second.ok && second.conflict !== first.conflict);
  assert.equal((await request('save', { content, overwrite: first.conflict })).ok, false);
  assert.equal(decode(fs.readFileSync(file)).cells[1].value, 'más reciente');
  assert.equal((await request('save', { content, overwrite: second.conflict })).ok, true);
  assert.equal(decode(fs.readFileSync(file)).cells[1].value, 'mío');
  assert.equal(registry.all[0].isDirty, false);
  fs.rmSync(file);
  const missing = await request('save', { content: edit('otro') });
  assert.ok(!missing.ok && missing.missing);
  fs.writeFileSync(file, sample('restaurado'));
  assert.ok((await request('reload', { conflict: missing.conflict })).ok);
  assert.equal(registry.all[0].cellAt(1).document.getText(), 'restaurado');
  assert.equal(snapshot().dirty, false);
});

test('la recarga inválida conserva el documento y una revocación cancela el guardado en curso', async t => {
  const { open, edit, request, file, snapshot, codec, state, registry } = setup(t);
  await open();
  const content = edit('guardar');
  const current = registry.all[0];
  fs.writeFileSync(file, 'incompleto');
  const { conflict } = await request('save', { content });
  assert.equal((await request('reload', { conflict })).ok, false);
  assert.equal(snapshot().content, content);
  assert.equal(current.isClosed, false);
  state.readonly = true;
  assert.equal((await request('save', { content, overwrite: conflict })).ok, false);
  state.readonly = false;
  const encode = codec.serializeNotebook;
  codec.serializeNotebook = data => { state.trusted = false; return encode(data); };
  assert.equal((await request('save', { content, overwrite: conflict })).ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'incompleto');
  assert.equal(snapshot().dirty, true);
});

test('la pérdida del proceso conserva celdas sin guardar hasta reiniciar', async t => {
  const { service, open, edit, request, start, host, snapshot, registry } = setup(t);
  await open();
  await request('edit', { content: edit('pendiente') });
  service.release('other');
  assert.equal(snapshot().online, true);
  service.release(owner);
  host.release();
  assert.equal(snapshot().online, false);
  assert.equal(snapshot().dirty, true);
  assert.match(snapshot().notice, /Reinicia/);
  assert.equal((await request('save', { content: snapshot().content })).ok, false);
  start();
  await service.restore(1);
  assert.equal(snapshot().online, true);
  assert.equal(registry.all[0].cellAt(1).document.getText(), 'pendiente');
  assert.equal(registry.all[0].isDirty, true);
});

test('reactiva el host con los cambios en memoria y restaura solo referencias al volver a abrir', async t => {
  const { service, open, edit, request, start, host, file, stored, snapshot, registry } = setup(t);
  await open();
  await request('edit', { content: edit('privado') });
  assert.deepEqual([...stored.values()].map(entries => [...entries]), [[[file, type]]]);
  service.begin([]);
  host.release();
  assert.equal(snapshot().online, false);
  assert.equal((await request('save', { content: snapshot().content })).ok, false);
  start();
  await service.restore(1);
  assert.equal(snapshot().online, true);
  assert.equal(registry.all[0].cellAt(1).document.getText(), 'privado');
  assert.equal(registry.all[0].isDirty, true);
  service.disconnect(1);
  await tick();
  await service.restore(1);
  assert.equal(registry.all[0].cellAt(1).document.getText(), '6 + 4');
  assert.equal(snapshot().dirty, false);
  await request('close');
  await service.restore(1);
  assert.equal(snapshot(), undefined);
});

test('rechaza rutas ajenas, enlaces salientes, duplicados y cargas de tamaño excesivo', async t => {
  const { open, root, parent, service, state, file, snapshot, request } = setup(t);
  const outer = path.join(parent, 'out.folio'), link = path.join(root, 'link.folio');
  fs.writeFileSync(outer, sample());
  assert.equal((await open(outer)).ok, false);
  if (process.platform !== 'win32') {
    fs.symlinkSync(outer, link);
    assert.equal((await open(link)).ok, false);
  }
  state.trusted = false;
  assert.deepEqual(service.choices(1, file), []);
  assert.equal((await open()).ok, false);
  state.trusted = true;
  assert.ok((await open()).ok);
  const data = parseBook(snapshot().content);
  assert.throws(() => encodeBook({ cells: [data.cells[0], data.cells[0]] }));
  assert.throws(() => encodeBook({ cells: Array(2001).fill(data.cells[0]) }));
  assert.equal((await request('edit', { content: 'null' })).ok, false);
  assert.equal(snapshot().dirty, false);
  if (process.platform !== 'win32') {
    fs.unlinkSync(file);
    fs.symlinkSync(outer, file);
    assert.equal((await request('save', { content: snapshot().content })).ok, false);
    assert.deepEqual(fs.readFileSync(outer), sample());
  }
});

async function eventually(condition) {
  for (let i = 0; i < 150; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('No llegó la respuesta del controlador.');
}

test('el controlador elegido ejecuta solo código, transmite salidas y serializa el resultado', async t => {
  const { host, open, request, snapshot, registry, file } = setup(t);
  let runs = 0;
  const changes = [];
  const controller = host.controllers.api('other').createNotebookController('otro', type, 'Intérprete',
    async (cells, notebook, self) => {
      runs++;
      assert.equal(self, controller);
      assert.equal(notebook, registry.all[0]);
      assert.deepEqual(cells, [notebook.cellAt(1)]);
      const task = self.createNotebookCellExecution(cells[0]);
      assert.throws(() => self.createNotebookCellExecution(cells[0]));
      assert.throws(() => self.createNotebookCellExecution(notebook.cellAt(0)));
      task.executionOrder = 12;
      task.start(11);
      const output = new api.NotebookCellOutput([api.NotebookCellOutputItem.stdout('prueba')]);
      await task.clearOutput();
      await task.replaceOutput(output);
      await task.replaceOutputItems(api.NotebookCellOutputItem.stdout('uno'), output);
      await task.appendOutputItems(api.NotebookCellOutputItem.stdout(' dos'), output);
      await task.appendOutput(new api.NotebookCellOutput([api.NotebookCellOutputItem.json({ n: 3 })]));
      task.end(true, 28);
      await assert.rejects(task.clearOutput());
    });
  controller.onDidChangeSelectedNotebooks(({selected}) => changes.push(selected));
  controller.supportedLanguages = ['javascript'];
  controller.supportsExecutionOrder = true;
  assert.throws(() => host.controllers.api('other').createNotebookController('otro', type, 'Id repetido'));
  registry.api(owner).onDidOpenNotebookDocument(book => controller.updateNotebookAffinity(book, api.NotebookControllerAffinity.Preferred));
  await open();
  await eventually(() => snapshot().controllers[0]?.preferred);
  assert.equal(runs, 0);
  const kernel = snapshot().controllers[0].token;
  const content = snapshot().content;
  assert.equal((await request('run', { index: 0, kernel, content })).ok, false);
  assert.equal(runs, 0);
  assert.ok((await request('run', { kernel, content })).ok);
  await eventually(() => !snapshot().run);
  assert.equal(snapshot().notice, undefined);
  assert.equal(runs, 1);
  assert.deepEqual(changes, [true]);
  const updated = parseBook(snapshot().content);
  assert.equal(snapshot().dirty, true);
  const cell = updated.cells[1];
  assert.equal(cell.outputs.length, 2);
  assert.equal(cell.outputs[0].items.map(item => Buffer.from(item.base64, 'base64').toString()).join(''), 'uno dos');
  assert.deepEqual(cell.executionSummary, { executionOrder: 12, success: true, timing: { startTime: 11, endTime: 28 } });
  assert.ok((await request('save', { content: snapshot().content })).ok);
  assert.deepEqual(decode(fs.readFileSync(file)).cells[1].executionSummary, cell.executionSummary);
  controller.dispose();
  await eventually(() => !snapshot().controllers.length);
  assert.deepEqual(changes, [true, false]);
  assert.equal((await request('run', { kernel, content })).ok, false);
});

test('interrumpir detiene el flujo, rechaza resultados viejos y mantiene salidas transitorias fuera del disco', async t => {
  const { host, open, request, snapshot, registry, service, file } = setup(t, { transientOutputs: true });
  let execution, stopped = 0, interrupted = 0;
  const controller = host.controllers.api(owner).createNotebookController('demo', type, 'Ejecutor', async ([cell]) => {
    execution = controller.createNotebookCellExecution(cell);
    execution.token.onCancellationRequested(() => stopped++);
    execution.start(50);
    await execution.appendOutput(new api.NotebookCellOutput([api.NotebookCellOutputItem.text('avance')]));
  });
  controller.interruptHandler = notebook => { assert.equal(notebook, registry.all[0]); interrupted++; };
  await open();
  await eventually(() => snapshot().controllers.length === 1);
  const kernel = snapshot().controllers[0].token;
  const content = snapshot().content;
  assert.ok((await request('run', { kernel, content, index: 1 })).ok);
  await eventually(() => snapshot().run?.running.includes(1));
  assert.equal(snapshot().dirty, false);
  assert.equal(registry.all[0].isDirty, false);
  assert.equal((await request('edit', { content })).ok, false);
  assert.equal((await request('save', { content })).ok, false);
  const forged = { key: snapshot().key, action: 'execution', run: snapshot().run.id, running: [], changes: [], finished: true };
  assert.equal((await service.update('other', forged)).ok, false);
  assert.ok((await request('interrupt')).ok);
  assert.equal(stopped, 1);
  assert.equal(interrupted, 1);
  assert.equal(snapshot().run, undefined);
  assert.equal((await service.update(owner, forged)).ok, false);
  await assert.rejects(execution.clearOutput());
  assert.deepEqual(fs.readFileSync(file), sample());
  assert.throws(() => controller.createNotebookCellExecution(registry.all[0].cellAt(1)));
});

test('no ejecuta al abrir, recargar, reiniciar, perder confianza o seleccionar otro controlador', async t => {
  const { open, host, request, service, state, snapshot, registry, start } = setup(t);
  let runs = 0;
  const kernel = () => host.controllers.api(owner).createNotebookController('user', type, 'Usuario', () => runs++);
  kernel();
  await open();
  await eventually(() => snapshot().controllers.length);
  const choice = snapshot().controllers[0].token;
  assert.ok((await request('controller', { kernel: choice })).ok);
  service.begin([]);
  host.release();
  start();
  kernel();
  await service.restore(1);
  await eventually(() => snapshot().controllers.length);
  assert.equal(registry.all.length, 1);
  state.trusted = false;
  assert.equal((await request('run', { kernel: choice, content: snapshot().content })).ok, false);
  assert.equal(runs, 0);
});

test('solo la salida seleccionada y sus recursos llegan al módulo y los mensajes vuelven al editor propietario', async t => {
  const { open, request, service, surfaces, host, registry, snapshot, root } = setup(t);
  const id = 'forge.folio.result';
  assert.deepEqual(record.notebookRenderer, manifest.notebookRenderer);
  const channel = host.messaging.create(owner, id);
  const received = [];
  channel.onDidReceiveMessage(value => received.push(value));
  await open();
  await request('show');
  const data = parseBook(snapshot().content);
  const cell = data.cells[1];
  cell.outputs = [{ items: [
    { mime: 'text/plain', base64: 'WA==' },
    { mime: 'application/x.folio+json', base64: 'e30=' },
  ], metadata: { label: '<script>' } }];
  await request('edit', { content: encodeBook(data) });
  const choice = { owner, renderer: id, cell: cell.id, index: 0 };
  assert.equal((await request('render', { ...choice, owner: 'other' })).ok, false);
  assert.equal((await request('render', { ...choice, cell: 'other' })).ok, false);
  assert.ok((await request('render', choice)).ok);
  const surface = surfaces[0], { key, view } = snapshot();
  const { options } = surface;
  assert.ok(!options.html.includes('<script>'));
  const source = JSON.parse(options.state());
  assert.equal(source.data, 'e30=');
  assert.equal(source.metadata.label, '<script>');
  assert.equal((await options.resource(source.module)).type, 'text/javascript');
  const file = path.join(root, 'local.js');
  fs.writeFileSync(file, 'hello');
  assert.equal(await options.resource('/resource' + require('node:url').pathToFileURL(file).pathname), undefined);
  const bounds = { x: 20, y: 60, width: 400, height: 150 };
  const query = { key, slot: view.slot, bounds };
  assert.equal(service.outputs.layout(2, query, 600, 400), false);
  assert.ok(service.outputs.layout(1, query, 600, 400));
  assert.equal(surface.bounds, undefined);
  options.message(JSON.stringify({ kind: 'ready', height: 80 }));
  assert.deepEqual(surface.bounds, bounds);
  options.message(JSON.stringify({ kind: 'message', message: { event: 3 } }));
  await tick();
  assert.equal(received.length, 1);
  assert.equal(received[0].editor.notebook, registry.all[0]);
  assert.ok(await channel.postMessage({ answer: 4 }, received[0].editor));
  assert.equal(await host.messaging.create('other', id).postMessage('no'), false);
  assert.deepEqual(surface.posts, [{ kind: 'message', message: { answer: 4 } }]);
  cell.outputs = [];
  await request('edit', { content: encodeBook(data) });
  assert.equal(surface.disposed, true);
  assert.equal(options.live(), false);
  assert.equal(snapshot().view, undefined);
  assert.equal(await channel.postMessage('late'), false);
});

test('renderizadores sin main respetan el requisito de mensajería y el modo seguro', async t => {
  const { open, service, snapshot } = setup(t);
  const [renderer] = manifest.notebookRenderer;
  const local = { ...record, id: 'solo.visual', main: null,
    notebookRenderer: [renderer, { ...renderer, id: 'opcional', requiresMessaging: 'optional' }] };
  service.begin([record], [local]);
  await open();
  assert.deepEqual(snapshot().renderers.map(entry => entry.id), ['opcional']);
  service.begin([]);
  assert.deepEqual(snapshot().renderers, []);
});
