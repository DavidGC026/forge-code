'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mountedTab, detachedTabs, refreshedTab } = require('../../src/extensions/mountedTabs.ts');
const { editorResourceContext } = require('../../src/extensions/menus.ts');

const file = { key: 4, owner: 'acme.mem', writable: true, uri: 'memlab:/d/nuevo%20archivo.ts', content: 'A' };
const root = { key: 4, stamp: 1, owner: 'acme.mem' };
const other = { id: 'local', path: '/d/nuevo archivo.ts', content: 'L' };

test('el editor de una carpeta virtual mantiene su esquema, nombre y lenguaje', () => {
  const tab = mountedTab(file, root);
  assert.equal(tab.name, 'nuevo archivo.ts');
  assert.equal(tab.language, 'typescript');
  assert.equal(editorResourceContext(tab).resourceScheme, 'memlab');
  assert.equal(editorResourceContext({ path: 'C:/foo.ts', name: 'foo.ts' }).resourceScheme, 'file');
  assert.equal(detachedTabs([tab], tab.id, [root]), undefined);
  assert.deepEqual(detachedTabs([tab, other], tab.id, []), { openTabs: [other], activeTabId: other.id });
});

test('un montaje nuevo con el mismo URI no recibe los cambios del borrador desconectado', () => {
  const tab = { ...mountedTab(file, root), content: 'editar', isUnsaved: true };
  const result = detachedTabs([other, tab], tab.id, [{ ...root, key: 5 }]);
  const draft = result.openTabs.at(-1);
  assert.equal(result.activeTabId, tab.id);
  assert.equal(draft.content, 'editar');
  assert.equal(draft.mounted.disconnected, file.uri);
  assert.equal(draft.mounted.writable, false);
  assert.notEqual(draft.path, file.uri);
  assert.equal(detachedTabs(result.openTabs, tab.id, []), undefined);
  assert.equal(refreshedTab(draft, 9, file), draft);
  assert.notEqual(mountedTab({ ...file, key: 5 }, root).id, draft.id);
});

test('un cambio tardío nunca sustituye una edición ni cruza montajes', () => {
  const tab = mountedTab(file, root);
  const dirty = { ...tab, isUnsaved: true };
  const latest = { ...file, content: 'B' };
  assert.equal(refreshedTab(tab, 0, latest), tab);
  assert.equal(refreshedTab(dirty, 2, latest), dirty);
  assert.equal(refreshedTab(tab, 2, { ...latest, key: 5 }), tab);
  const updated = refreshedTab(tab, 2, latest);
  assert.equal(updated.content, 'B');
  assert.equal(updated.savedContent, 'B');
  const offline = refreshedTab(updated, 3, 'sin conexión');
  assert.equal(offline.content, 'B');
  assert.equal(offline.mounted.error, 'sin conexión');
});
