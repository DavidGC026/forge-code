'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HostTrees } = require('../../dist-electron/extension-host/trees.js');
const { TreeItem } = require('../../dist-electron/extension-host/vscode-api/tree-item.js');
const { EventEmitter, Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { TreeService } = require('../../dist-electron/extensions/application/tree-service.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { parseActivationEvent, effectiveActivationEvents, matchesTrigger } = require('../../dist-electron/extensions/domain/activation-events.js');
const { TREE_LIMITS, readBranch } = require('../../dist-electron/extensions/domain/trees.js');

const manifest = new VscodeManifestReader().read(JSON.stringify({
  publisher: 'sample', name: 'forest', version: '1.0.0', main: './extension.js',
  contributes: {
    menus: { 'view/item/context': [{ command: 'inspect' }, { command: 'other' }] },
    viewsContainers: { activitybar: [{ id: 'forest', title: 'Bosque', icon: 'file:///etc/ignored' }] },
    views: { forest: [
      { id: 'forest.nodes', name: 'Ramas', when: 'workspaceOpen' },
      { id: 'forest.nodes', name: 'Duplicate' }, { id: 'bad id', name: 'bad' },
      { id: 'web', type: 'webview', name: 'Web' },
      { id: 'broken', name: 'bad', when: {} },
    ] },
  },
}));
const id = 'forest.nodes';
const owner = 'sample.forest';
const turn = () => new Promise(resolve => setImmediate(resolve));
test('views normalize safely, persist and activate implicitly only under the matching trigger', () => {
  assert.deepEqual(manifest.viewsContainers, [{ id: 'forest', title: 'Bosque', location: 'activitybar' }]);
  assert.equal(manifest.views.length, 2);
  const record = decodeInstalledExtensionRecord(owner, { ...manifest, dir: '/tmp/fixture' });
  assert.deepEqual(record.views, manifest.views);
  assert.deepEqual(record.viewsContainers, manifest.viewsContainers);
  const trigger = { kind: 'view', view: id };
  assert.deepEqual(parseActivationEvent('onView:' + id), trigger);
  assert.ok(matchesTrigger(trigger, trigger));
  assert.ok(!matchesTrigger(trigger, { kind: 'view', view: 'unrelated' }));
  assert.ok(effectiveActivationEvents(record).includes('onView:' + id));
  assert.deepEqual(effectiveActivationEvents({ ...record, main: null }), []);
});

function setup(t, provider, options) {
  const event = new EventEmitter();
  const activations = [], runs = [], visibility = [], reveals = [];
  const service = new TreeService({
    activate: async view => activations.push(view),
    changed() {},
    send: async (who, request) => trees.accept(who, request),
  });
  const trees = new HostTrees({
    send: async (who, change) => service.update(who, change),
    reveal: async (who, event) => {
      const target = service.reveal(who, event);
      reveals.push({ event, target });
      return !!target;
    },
    execute: async (command, args) => { runs.push([command, args]); },
    owns: (who, command) => who === owner && command === 'inspect',
    warn: assert.fail,
  });
  service.begin([manifest]);
  const snapshot = () => service.snapshot().views[0];
  const view = trees.api(owner).createTreeView(id, {
    treeDataProvider: { onDidChangeTreeData: event.event, ...provider }, ...options,
  });
  view.onDidChangeVisibility(e => visibility.push(e.visible));
  const request = (action, window = 2, at = snapshot()) =>
    service.request(window, { key: at.key, revision: at.revision, ...action });
  const show = (window = 2) => request({ action: 'visible', visible: true }, window);
  const children = (parent, window) => request({ action: 'children', parent }, window);
  t.after(() => trees.release());
  return { trees, service, event, view, activations, runs, visibility, snapshot, request, show, children, reveals };
}

test('lazy tree branches preserve element identity, commands and visibility across two windows', async t => {
  const folder = { name: 'Folder' }, file = { name: 'file.txt' };
  file.circular = file;
  let loaded = 0;
  const app = setup(t, {
    getChildren(parent) {
      assert.equal(currentExtension(), owner);
      loaded++;
      return parent === folder ? [file] : [folder];
    },
    getTreeItem(element) {
      const item = new TreeItem(element === folder ? 'Folder' : Uri.file('/w/file.txt'), element === folder ? 1 : 0);
      if (element === file) item.command = { command: 'demo.run', arguments: [file] };
      return item;
    },
  });
  assert.equal(app.service.snapshot().views.length, 1);
  assert.equal(app.snapshot().containerName, 'Bosque');
  assert.deepEqual(app.activations, []);
  assert.equal(await app.children(), null);
  assert.ok(await app.show());
  assert.ok(await app.show(3));
  assert.equal(app.view.visible, true);
  assert.deepEqual(app.activations, [id]);
  assert.equal(loaded, 0);
  const result = await Promise.all([app.children(), app.children(undefined, 3)]);
  assert.deepEqual(result[0], result[1]);
  assert.equal(loaded, 1);
  const root = result[0].nodes[0];
  const entries = await app.children(root.handle);
  assert.doesNotThrow(() => JSON.stringify(entries));
  const leaf = entries.nodes[0];
  assert.equal(leaf.label, 'file.txt');
  const run = { action: 'run', handle: leaf.handle };
  assert.equal(await app.request(run, 3), null);
  assert.ok(await app.request(run));
  assert.equal(app.runs[0][1][0], file);
  assert.equal(await app.request({ action: 'menu', handle: leaf.handle, command: 'fake' }), null);
  assert.equal(await app.request({ action: 'menu', handle: leaf.handle, command: 'other' }), false);
  assert.equal(await app.request({ action: 'menu', handle: leaf.handle, command: 'inspect' }), true);
  assert.equal(app.runs[1][1][0], file);
  assert.equal(app.runs[1][1][1][0], file);
  app.service.close(2);
  assert.equal(await app.request(run), null);
  assert.equal(app.view.visible, true);
  app.service.close(3);
  assert.deepEqual(app.visibility, [true, false]);
});

test('tree updates deliver owner events, metadata, selection, checkboxes and expansion', async t => {
  const app = setup(t, { getChildren: () => [0, false], getTreeItem: value =>
    Object.assign(new TreeItem(String(value), 1), { checkboxState: 0 }) }, { canSelectMany: true });
  app.view.title = 'Acciones';
  app.view.badge = { value: 2, tooltip: 'Tareas' };
  await app.show();
  assert.equal(app.snapshot().title, 'Acciones');
  assert.equal(app.snapshot().badge.value, 2);
  const { nodes } = await app.children();
  const handle = nodes[0].handle;
  const events = [];
  app.view.onDidExpandElement(e => events.push(e.element));
  app.view.onDidCollapseElement(e => events.push(e.element));
  app.view.onDidChangeCheckboxState(e => events.push(e.items));
  app.view.onDidChangeSelection(e => events.push(e.selection));
  assert.ok(await app.request({ action: 'expand', handle, expanded: true }));
  assert.ok(await app.request({ action: 'expand', handle, expanded: false }));
  assert.ok(await app.request({ action: 'check', handle, checked: true }));
  assert.ok(await app.request({ action: 'select', selection: nodes.map(n => n.handle) }));
  assert.deepEqual(events, [0, 0, [[0, 1]], [0, false]]);
  assert.deepEqual(app.view.selection, [0, false]);
  assert.equal(await app.request({ action: 'select', selection: [999] }), null);
});

test('wrong owner, stale requests, delayed commands, disposal and previous generations lose access', async t => {
  let finish, cancelled = false;
  const app = setup(t, { getChildren: () => ['a'], getTreeItem: n => new TreeItem(n),
    resolveTreeItem: (item, _, token) => new Promise(resolve => {
      token.onCancellationRequested(() => { cancelled = true; });
      finish = () => resolve({ ...item, command: { command: 'boom' } });
    }),
  });
  const old = app.snapshot();
  assert.equal(app.service.update('other', { id, provider: 1, revision: 1, kind: 'remove' }), false);
  assert.equal(app.trees.accept('other', { id, provider: 1, revision: 1, action: 'children' }), null);
  await app.show();
  const handle = (await app.children()).nodes[0].handle;
  const run = { action: 'run', handle };
  const delayed = app.request(run);
  app.event.fire();
  app.event.fire();
  await turn();
  assert.equal(app.snapshot().revision, old.revision + 1);
  finish();
  assert.equal(await delayed, null);
  assert.ok(cancelled);
  assert.deepEqual(app.runs, []);
  assert.equal(await app.request(run, 2, old), null);
  assert.equal(await app.request(run), null);
  app.trees.release(owner);
  assert.equal(app.snapshot().ready, false);
  app.service.begin([manifest]);
  assert.notEqual(app.snapshot().key, old.key);
  assert.equal(await app.request({ action: 'visible', visible: true }, 2, old), null);
  app.service.begin([]);
  assert.deepEqual(app.service.snapshot().views, []);
});

test('large trees bound loading, suppress cycles and reject forged branch payloads', async t => {
  const app = setup(t, {
    getChildren: parent => parent === undefined ? Array.from({ length: 50000 }, (_, i) => i) : [parent],
    getTreeItem: value => new TreeItem(String(value), 2),
  });
  await app.show();
  const result = await app.children();
  assert.ok(result.limited);
  assert.equal(result.nodes.length, TREE_LIMITS.children);
  assert.deepEqual((await app.children(result.nodes[0].handle)).nodes, []);
  const item = result.nodes[1];
  assert.equal(readBranch({ nodes: [item, item] }), null);
  assert.equal(readBranch({ nodes: [{ ...item, state: 6 }] }), null);
  assert.equal(readBranch({ nodes: [{ ...item, command: { name: 'x' } }] }).nodes[0].command, false);
});

test('reveal follows stable IDs before the view opens and never crosses owners or revisions', async t => {
  const paths = [];
  const app = setup(t, {
    getParent(element) { return element.name === 'leaf' ? { name: 'branch' } : undefined; },
    getChildren(parent) {
      paths.push(parent?.name);
      return parent ? [{ name: 'leaf' }] : [{ name: 'branch' }, { name: 'skip' }];
    },
    getTreeItem: item => Object.assign(new TreeItem(item.name, item.name === 'leaf' ? 0 : 1), { id: item.name }),
  });
  await app.view.reveal({ name: 'leaf' }, { select: false, expand: 99, focus: true });
  const { event, target } = app.reveals[0];
  assert.equal(target.key, app.snapshot().key);
  assert.equal(target.expand, 3);
  assert.equal(target.select, false);
  assert.equal(target.focus, true);
  assert.equal(app.service.reveal('other', event), null);
  await app.show();
  const branch = (await app.children()).nodes[0];
  const leaf = (await app.children(branch.handle)).nodes[0];
  assert.deepEqual(target.path, [branch.handle, leaf.handle]);
  assert.deepEqual(paths, [undefined, 'branch']);
  app.event.fire();
  await turn();
  assert.equal(app.service.reveal(owner, event), null);
});

test('a missing parent API, cycles and view disposal stop reveal without a renderer request', async t => {
  const item = new TreeItem('item');
  const base = { getChildren: () => [item], getTreeItem: i => i };
  await assert.rejects(setup(t, base).view.reveal(item));
  const app = setup(t, { ...base, getParent: i => i });
  await assert.rejects(app.view.reveal(item));
  app.view.dispose();
  await assert.rejects(app.view.reveal(item));
  assert.equal(app.reveals.length, 0);
});

for (const manual of [false, true]) {
  test('loaded and lazy checkbox propagation respects manual=' + manual, async t => {
    const app = setup(t, {
      getChildren: item => !item ? ['root'] : ['one', 'two'],
      getTreeItem: item => Object.assign(new TreeItem(item, item === 'root' ? 1 : 0), { checkboxState: 0 }),
    }, { manageCheckboxStateManually: manual });
    const changes = [];
    app.view.onDidChangeCheckboxState(event => changes.push(event.items));
    await app.show();
    const root = (await app.children()).nodes[0];
    const check = (entry, checked) => app.request({ action: 'check', handle: entry.handle, checked });
    await check(root, true);
    const [a, b] = (await app.children(root.handle)).nodes;
    assert.equal(a.checked, !manual);
    assert.equal(b.checked, !manual);
    await check(root, false);
    assert.deepEqual(changes.at(-1), manual ? [['root', 0]] : [['root', 0], ['one', 0], ['two', 0]]);
    await check(a, true);
    await check(b, true);
    assert.equal((await app.children()).nodes[0].checked, !manual);
    const checks = new Map(app.snapshot().checks);
    assert.equal(checks.get(root.handle), !manual);
    assert.equal(checks.get(b.handle), true);
    app.event.fire();
    await turn();
    assert.equal(app.snapshot().checks, undefined);
  });
}
