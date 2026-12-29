const assert = require('node:assert/strict');
const test = require('node:test');

const { VscodeManifestReader } = require(
  '../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js'
);
const { decodeInstalledExtensionRecord } = require(
  '../../dist-electron/extensions/infrastructure/json-extension-registry.js'
);
// Renderer modules, imported unbundled via Node's TS type stripping.
const {
  buildMenuItems,
  menuTree,
  filterMenuItems,
  explorerResourceContext,
} = require('../../src/extensions/menus.ts');
const { ContextKeyService } = require('../../src/extensions/contextKeys.ts');

// ── Manifest normalization ──────────────────────────────────────────────

function readManifest(contributes) {
  return new VscodeManifestReader().read(JSON.stringify({
    name: 'mnu',
    publisher: 'forge-tests',
    version: '1.0.0',
    engines: { vscode: '*' },
    contributes,
  }));
}

test('reader flattens contributes.menus and skips undeclared submenus', () => {
  const manifest = readManifest({
    menus: {
      'explorer/context': [
        { command: 'demo.open', when: '!explorerResourceIsFolder', group: 'navigation' },
        { command: 'demo.pack', group: '2_workspace@1' },
        { submenu: 'demo.sub' }, // no local declaration
      ],
      'editor/context': [{ command: 'demo.open' }],
      '': [{ command: 'demo.ignored' }], // blank menu id: dropped
    },
  });

  assert.equal(manifest.menus.length, 3);
  assert.deepEqual(manifest.menus[0], {
    menu: 'explorer/context',
    command: 'demo.open',
    when: '!explorerResourceIsFolder',
    group: 'navigation',
  });
  assert.deepEqual(
    manifest.menus.map((m) => m.menu),
    ['explorer/context', 'explorer/context', 'editor/context'],
  );
});

test('registry decoder round-trips menus and tolerates legacy records', () => {
  const manifest = readManifest({
    menus: { 'explorer/context': [{ command: 'demo.open', when: 'x', group: 'g' }] },
  });
  const record = { ...manifest, dir: '/tmp/somewhere', enabled: true };
  const decoded = decodeInstalledExtensionRecord(record.id, JSON.parse(JSON.stringify(record)));
  assert.deepEqual(decoded.menus, manifest.menus);

  const legacy = decodeInstalledExtensionRecord('a.b', { dir: '/tmp/x' });
  assert.deepEqual(legacy.menus, []);
});

// ── Renderer helpers ────────────────────────────────────────────────────

function source(id, { enabled = true, commands = [], menus = [] } = {}) {
  return { id, enabled, displayName: id, commands, menus };
}

test('buildMenuItems resolves titles across extensions and orders by group', () => {
  const provider = source('a.commands', {
    commands: [
      { command: 'demo.open', title: 'Open Preview', category: 'Demo' },
      { command: 'demo.pack', title: 'Pack', category: null },
    ],
  });
  const contributor = source('b.menus', {
    menus: [
      { menu: 'explorer/context', command: 'demo.pack', when: null, group: '2_workspace@2' },
      { menu: 'explorer/context', command: 'demo.unknown', when: null, group: '2_workspace@1' },
      { menu: 'explorer/context', command: 'demo.open', when: null, group: 'navigation' },
      { menu: 'editor/context', command: 'demo.open', when: null, group: null },
    ],
  });

  const items = buildMenuItems([provider, contributor], 'explorer/context');
  assert.deepEqual(items.map((i) => i.command), [
    'demo.open', // navigation first
    'demo.unknown', // 2_workspace@1
    'demo.pack', // 2_workspace@2
  ]);
  assert.equal(items[0].title, 'Demo: Open Preview', 'title resolved from another extension');
  assert.equal(items[1].title, 'demo.unknown', 'unknown commands fall back to the id');
  assert.equal(items[2].title, 'Pack');
  assert.equal(items[0].ownerId, 'b.menus');
});

test('disabled extensions contribute neither items nor titles', () => {
  const disabled = source('a.off', {
    enabled: false,
    commands: [{ command: 'demo.open', title: 'Nope', category: null }],
    menus: [{ menu: 'explorer/context', command: 'demo.open', when: null, group: null }],
  });
  const active = source('b.on', {
    menus: [{ menu: 'explorer/context', command: 'demo.open', when: null, group: null }],
  });

  const items = buildMenuItems([disabled, active], 'explorer/context');
  assert.equal(items.length, 1);
  assert.equal(items[0].ownerId, 'b.on');
  assert.equal(items[0].title, 'demo.open', 'the disabled title does not leak');
});

test('filterMenuItems + resource context gate visibility per node', () => {
  const contextService = new ContextKeyService(() => {});
  const items = buildMenuItems([
    source('a.ext', {
      menus: [
        { menu: 'explorer/context', command: 'html.preview', when: "resourceExtname == '.html'", group: null },
        { menu: 'explorer/context', command: 'folder.zip', when: 'explorerResourceIsFolder', group: null },
        { menu: 'explorer/context', command: 'always.there', when: null, group: null },
      ],
    }),
  ], 'explorer/context');

  const onHtml = filterMenuItems(items, (when) =>
    contextService.match(when, explorerResourceContext({
      path: '/w/index.html', name: 'index.html', type: 'file',
    })),
  );
  assert.deepEqual(onHtml.map((i) => i.command), ['html.preview', 'always.there']);

  const onFolder = filterMenuItems(items, (when) =>
    contextService.match(when, explorerResourceContext({
      path: '/w/src', name: 'src', type: 'directory',
    })),
  );
  assert.deepEqual(onFolder.map((i) => i.command), ['folder.zip', 'always.there']);
});

test('explorerResourceContext mirrors the VS Code resource keys', () => {
  assert.deepEqual(
    explorerResourceContext({ path: '/w/a.test.ts', name: 'a.test.ts', type: 'file' }),
    {
      resourceScheme: 'file',
      resourcePath: '/w/a.test.ts',
      resourceFilename: 'a.test.ts',
      resourceExtname: '.ts',
      explorerResourceIsFolder: false,
    },
  );
  const folder = explorerResourceContext({ path: '/w/src', name: 'src', type: 'directory' });
  assert.equal(folder.resourceExtname, '');
  assert.equal(folder.explorerResourceIsFolder, true);

  const dotfile = explorerResourceContext({ path: '/w/.gitignore', name: '.gitignore', type: 'file' });
  assert.equal(dotfile.resourceExtname, '', 'a leading dot is not an extension');
});

test('overlay extras do not leak into the shared context state', () => {
  const contextService = new ContextKeyService(() => {});
  contextService.set('resourceExtname', '.md');
  assert.equal(
    contextService.match("resourceExtname == '.html'", { resourceExtname: '.html' }),
    true,
    'the overlay wins while present',
  );
  assert.equal(
    contextService.match("resourceExtname == '.md'"),
    true,
    'the stored value is untouched afterwards',
  );
});

test('title and row menus use icon ids, enablement and the current view context', () => {
  const manifest = readManifest({
    commands: [
      { command: 'inspect', title: 'Inspeccionar', icon: '$(info)', enablement: 'checks.inspect' },
      { command: 'show', title: 'Mostrar', icon: 'https://invalid.test/icon' },
    ],
    menus: {
      'view/item/context': [{ command: 'inspect', when: 'view == checks && viewItem == step', group: 'inline' }],
      'editor/title': [{ command: 'show', when: 'resourceExtname == .js' }],
    },
  });
  const entry = decodeInstalledExtensionRecord(manifest.id, { ...manifest, dir: '/tmp/sample' });
  const menu = buildMenuItems([entry], 'view/item/context');
  const context = new ContextKeyService(assert.fail);
  const visible = (view, viewItem) => filterMenuItems(menu, expr => context.match(expr, { view, viewItem }));
  assert.equal(menu[0].icon, 'info');
  assert.equal(buildMenuItems([entry], 'editor/title')[0].icon, undefined);
  assert.deepEqual(visible('checks', 'step'), []);
  context.replaceExtensions([['checks.inspect', true]]);
  assert.deepEqual(visible('checks', 'step'), menu);
  assert.deepEqual(visible('checks', 'folder'), []);
  assert.deepEqual(visible('other', 'step'), []);
});

test('menu resource arguments arrive as URI objects without transforming normal extensions data', () => {
  const { reviveCommandArguments } = require('../../dist-electron/extension-host/vscode-api/resource-uri.js');
  const { Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
  const resource = '/work/space #1.ts';
  const other = { $forgeResource: resource, extra: true };
  const [file, raw, item] = reviveCommandArguments([{ $forgeResource: resource }, resource, other]);
  assert.equal(file instanceof Uri, true);
  assert.equal(file.fsPath, resource);
  assert.equal(raw, resource);
  assert.equal(item, other);
});

test('nested menus keep leaf authorization, group order, icons and all parent conditions', () => {
  const manifest = readManifest({
    submenus: [{ id: 'tools', label: 'Tools', icon: '$(tools)' }, { id: 'actions', label: 'Actions' }],
    commands: [{ command: 'go', title: 'Run', enablement: 'ready' }],
    menus: {
      'view/item/context': [{ command: 'plain' }, { submenu: 'tools', group: 'navigation', when: 'opened' }],
      tools: [{ submenu: 'actions', when: 'active' }],
      actions: [{ command: 'go', when: 'selected' }, { submenu: 'tools' }],
    },
  });
  assert.equal(manifest.menus.length, 2);
  const decoded = decodeInstalledExtensionRecord(manifest.id, JSON.parse(JSON.stringify({
    ...manifest, dir: '/tmp/fixture', enabled: true,
  })));
  assert.deepEqual(decoded.menus, manifest.menus);
  assert.equal(decoded.menus[1].menu, 'view/item/context');
  assert.equal(decoded.menus[1].command, 'go');
  const all = buildMenuItems([decoded], 'view/item/context');
  for (const hidden of ['ready', 'active', 'opened', 'selected']) {
    assert.deepEqual(filterMenuItems(all, expr => expr !== hidden).map(x => x.command), ['plain']);
  }
  const tree = menuTree(filterMenuItems(all, () => true));
  assert.deepEqual(tree.map(x => x.title), ['Tools', 'plain']);
  assert.equal(tree[0].icon, 'tools');
  assert.equal(tree[0].branch.items[0].title, 'Actions');
  assert.equal(tree[0].branch.items[0].branch.items[0].title, 'Run');
  assert.equal(menuTree(buildMenuItems([decoded, { ...decoded, id: 'other.extension' }], 'view/item/context'))
    .filter(x => x.branch).length, 2);
});

test('bad paths do not promote a gated action and repeated nested references have a size limit', () => {
  const data = { id: 'a.b', dir: '/tmp/test', menus: [
    { menu: 'view/title', command: 'x', trail: [{ id: 'bad' }] },
    { menu: 'view/title', command: 'y', trail: [{ id: 'a', label: 'A' }, { id: 'a', label: 'A' }] },
    { menu: 'view/title', command: 'z', trail: 'fake' },
  ] };
  assert.deepEqual(decodeInstalledExtensionRecord(data.id, data).menus, []);
  const submenus = Array.from({ length: 7 }, (_, i) => ({ id: 'menu' + i, label: 'Menu ' + i }));
  const menus = { 'editor/title': [{ submenu: 'menu0' }] };
  for (const [index, sub] of submenus.entries()) {
    menus[sub.id] = [{ command: 'go' + index }, ...Array(20).fill({ submenu: 'menu' + (index + 1) })];
  }
  const flat = readManifest({ menus, submenus }).menus;
  assert.ok(flat.length > 0 && flat.every(item => item.trail.length <= 5));
  assert.ok(JSON.stringify(flat).length <= 2.1 * 1024 * 1024);
});
