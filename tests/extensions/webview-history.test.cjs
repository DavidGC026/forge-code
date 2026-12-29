'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { HostWebviews } = require('../../dist-electron/extension-host/webviews.js');
const { WebviewHistory } = require('../../dist-electron/extensions/application/webview-history.js');
const { WebviewService } = require('../../dist-electron/extensions/application/webview-service.js');
const { parseActivationEvent } = require('../../dist-electron/extensions/domain/activation-events.js');

const type = 'notes.panel', workspace = '/one';
const record = { id: 'tests.restore', dir: '/install', activationEvents: ['onWebviewPanel:' + type] };
const repository = () => {
  const disk = new Map();
  return {
    disk,
    read: key => new Map(disk.get(key) ?? []),
    write: (key, entries) => disk.set(key, new Map(entries)),
  };
};

test('el historial asocia cada panel al proyecto, al proveedor, a la instalación y al evento explícito', () => {
  assert.deepEqual(parseActivationEvent('onWebviewPanel:' + type), { kind: 'webviewPanel', type });
  const store = repository();
  const first = new WebviewHistory(store);
  const slot = first.bind(workspace, record, 'panel', type);
  slot.save('Apuntes', '{"idioma":"es"}');
  first.bind(workspace, record, 'sidebar', 'side').save('Sección', '[1]');
  assert.equal(first.bind(workspace, record, 'panel', 'unknown'), undefined);
  first.end();
  const next = new WebviewHistory(store);
  assert.deepEqual(next.panels(workspace, record), [
    { id: slot.id, type, title: 'Apuntes', role: 'panel', state: '{"idioma":"es"}' },
  ]);
  assert.equal(next.sidebar(workspace, record, 'side').state, '[1]');
  assert.deepEqual(next.panels('/two', record), []);
  for (const patch of [{ id: 'tests.other' }, { dir: '/other' }, { activationEvents: [] }]) {
    assert.deepEqual(next.panels(workspace, { ...record, ...patch }), []);
  }
  next.bind(workspace, record, 'panel', type, slot.id).forget();
  next.flush();
  assert.equal(new WebviewHistory(store).panels(workspace, record).length, 0);
});

test('sin llavero solo se restaura en memoria y nunca se sobrescribe el almacén', () => {
  const blocked = { read() { throw new Error('locked'); }, write: assert.fail };
  const first = new WebviewHistory(blocked);
  const slot = first.bind(workspace, record, 'panel', type);
  slot.save('A', '1');
  slot.save('B', 'bad JSON');
  first.end();
  assert.equal(first.panels(workspace, record)[0].state, '1');
  assert.deepEqual(new WebviewHistory(blocked).panels(workspace, record), []);
});

test('se descartan registros malformados y se acota el historial', () => {
  const store = repository();
  const history = new WebviewHistory(store);
  for (let i = 0; i < 30; i++) history.bind(workspace, record, 'panel', type).save('P' + i, String(i));
  history.flush();
  const entries = [...store.disk.values()][0];
  assert.equal(entries.size, 16);
  assert.equal(history.panels(workspace, record).length, 8);
  entries.clear();
  entries.set('a'.repeat(32), '{');
  entries.set('b'.repeat(32), JSON.stringify({ type, role: 'panel', title: 'T', state: 'not json' }));
  entries.set('c'.repeat(32), JSON.stringify({ type, role: 'panel', title: 'T', state: 'false', html: 'omitir' }));
  const copy = new WebviewHistory(store).panels(workspace, record);
  assert.equal(copy.length, 1);
  assert.equal(copy[0].html, undefined);
  assert.equal(copy[0].state, 'false');
});

test('la restauración exige confianza y crea un origen y opciones nuevos sin duplicar la vista', async () => {
  const store = repository(), requests = [];
  const first = new WebviewHistory(store);
  first.bind(workspace, record, 'panel', type).save('Notas', '{"count":9}');
  first.flush();
  let trusted = false;
  const service = new WebviewService({
    repository: store, trusted: () => trusted, client: () => 10, workspace: () => workspace, changed() {},
    activate: async (id, event) => requests.push([id, event]),
    send: async (id, request) => host.accept(id, request),
  });
  const host = new HostWebviews({
    send: async (id, _method, change) => service.update(id, change), warn: assert.fail,
  }, true);
  const api = host.api(record.id);
  const results = [];
  const serializer = {
    deserializeWebviewPanel(panel, state) {
      results.push({ state, html: panel.webview.html, options: panel.webview.options, source: panel.webview.cspSource });
      panel.webview.html = '<b>Notas</b>';
    },
  };
  api.registerWebviewPanelSerializer(type, serializer);
  assert.throws(() => api.registerWebviewPanelSerializer(type, serializer), /duplicado/);
  service.begin([record]);
  await service.restore();
  assert.deepEqual(requests, []);
  trusted = true;
  await Promise.all([service.restore(), service.restore()]);
  await service.restore();
  assert.equal(service.snapshot(10).panels.length, 1);
  assert.deepEqual(requests, [[record.id, 'onWebviewPanel:' + type]]);
  assert.deepEqual(results[0].state, { count: 9 });
  assert.equal(results[0].html, '');
  assert.equal(results[0].options.enableScripts, false);
  service.disconnect(10);
  await service.restore(12);
  assert.notEqual(results[0].source, results[1].source);
  const key = service.snapshot(12).panels[0].key;
  assert.equal(service.request(12, { key, action: 'close' }, 500, 500), true);
  service.begin([]);
  assert.equal(new WebviewHistory(store).panels(workspace, record).length, 0);
});
