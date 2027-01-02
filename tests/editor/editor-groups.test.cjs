'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const { createStore } = require('zustand/vanilla');
const groups = require('../../src/store/utils/editorGroups.ts');

function load(file, modules) {
  const source = fs.readFileSync(path.join(__dirname, '../../src/store', file), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const out = {};
  new Function('exports', 'require', outputText)(out, id => {
    const found = Object.keys(modules).find(name => id.endsWith(name));
    if (!found) throw Error(id);
    return modules[found];
  });
  return out;
}
const { withGroups } = load('withGroups.ts', { '/editorGroups': groups });
const { createGroupsSlice } = load('slices/groupsSlice.ts', { '/editorGroups': groups });

const tab = (id, more) => ({ id, name: id, path: '/w/' + id, content: '', savedContent: '', isUnsaved: false, ...more });
/** The real store wrapper and slice. The other slices only write `openTabs`
 * and `activeTabId`, which is what these stand-ins do. */
function setup(ids = ['a', 'b', 'c'], extra = {}) {
  const prompts = [];
  const store = createStore(withGroups((set, get, api) => ({
    ...createGroupsSlice(set, get, api),
    openTabs: [], activeTabId: null,
    setActiveTab: id => set({ activeTabId: id }),
    canClose: async closing => { prompts.push(closing); return extra.allow !== false; },
    closeTab: async id => {
      set(state => {
        const index = state.openTabs.findIndex(item => item.id === id);
        const openTabs = state.openTabs.filter(item => item.id !== id);
        return { openTabs, activeTabId: state.activeTabId === id ? openTabs[Math.min(index, openTabs.length - 1)]?.id ?? null : state.activeTabId };
      });
      return true;
    },
    openFilePath: async (file, options) => {
      const id = file.slice(3);
      const existing = get().openTabs.some(item => item.id === id);
      set(state => ({
        openTabs: existing ? state.openTabs : [...state.openTabs, tab(id)],
        activeTabId: options?.makeFrontmost === false ? state.activeTabId : id,
      }));
      return { success: true, filePath: file };
    },
  })));
  store.setState({ openTabs: ids.map(id => typeof id === 'string' ? tab(id) : id), activeTabId: typeof ids[0] === 'string' ? ids[0] : ids[0]?.id ?? null });
  const view = () => {
    const { editorGroups, focusedGroup, activeTabId } = store.getState();
    assert.equal(editorGroups[focusedGroup].active, activeTabId, 'el documento activo es el del grupo con foco');
    return editorGroups.map((group, index) => (index === focusedGroup ? '*' : '') + group.tabs.map(id => id === group.active ? '[' + id + ']' : id).join(' ')).join(' | ');
  };
  return { ...store, view, prompts, state: store.getState };
}

test('a single group follows every writer of openTabs', () => {
  const { setState, view, state } = setup();
  assert.equal(view(), '*[a] b c');
  setState(s => ({ openTabs: [...s.openTabs, tab('d')], activeTabId: 'd' }));
  assert.equal(view(), '*a b c [d]');
  setState({ openTabs: [], activeTabId: null });
  assert.equal(view(), '*');
  const before = state().editorGroups;
  setState({ cursorPosition: 1 });
  setState({ activeTabId: null });
  assert.equal(state().editorGroups, before, 'sin cambios se conserva la referencia');
});

test('splitting shows the same document twice and new files open in the focused group', () => {
  const { setState, view, state } = setup();
  assert.equal(state().splitEditor('row'), true);
  assert.equal(view(), '[a] b c | *[a]');
  setState(s => ({ openTabs: [...s.openTabs, tab('d')], activeTabId: 'd' }));
  assert.equal(view(), '[a] b c | *a [d]');
  // Background documents are added without changing what is shown.
  setState(s => ({ openTabs: [...s.openTabs, tab('e')] }));
  assert.equal(view(), '[a] b c | *a [d] e');
});

test('activating a document moves the focus only when the focused group lacks it', () => {
  const { setState, view, state } = setup();
  state().splitEditor();
  setState({ activeTabId: 'c' });
  assert.equal(view(), '*a b [c] | [a]');
  setState({ activeTabId: 'a' });
  assert.equal(view(), '*[a] b c | [a]');
  state().focusGroup(1);
  assert.equal(view(), '[a] b c | *[a]');
  setState({ activeTabId: 'a' });
  assert.equal(view(), '[a] b c | *[a]');
});

test('closing continues with the neighbour of the same group and an empty group disappears', async () => {
  const { setState, view, state } = setup(['a', 'b', 'c', 'd']);
  state().showInGroup('c', 'other', { move: true });
  state().showInGroup('d', 1, { move: true });
  assert.equal(view(), '[a] b | *c [d]');
  await state().closeTab('d');
  assert.equal(view(), '[a] b | *[c]');
  await state().closeTab('c');
  assert.equal(view(), '*[a] b');
  // The first group can be the one that goes: the other keeps its identity.
  state().showInGroup('b', 'other', { move: true });
  const { id } = state().editorGroups[1];
  await state().closeTab('a');
  assert.equal(view(), '*[b]');
  assert.equal(state().editorGroups[0].id, id);
  state().setSplitRatio(7);
  assert.equal(state().splitRatio, 0.85);
  setState(s => ({ openTabs: [...s.openTabs, tab('x')] }));
  state().splitEditor('column');
  assert.equal(state().splitRatio, 0.5);
  assert.notEqual(state().editorGroups[0].id, state().editorGroups[1].id);
});

test('closing a shared document only closes that view, without asking to save', async () => {
  const { view, state, prompts } = setup([tab('a', { isUnsaved: true }), tab('b')]);
  state().splitEditor();
  assert.equal(await state().closeView('a'), true);
  assert.equal(view(), '*[a] b');
  assert.equal(state().openTabs.length, 2);
  assert.deepEqual(prompts, []);
  await state().closeView('a');
  assert.equal(view(), '*[b]');
});

test('a renamed or replaced tab keeps its place in both groups', () => {
  const { setState, view, state } = setup();
  state().splitEditor();
  setState(s => ({ openTabs: s.openTabs.map(item => item.id === 'a' ? tab('z') : item), activeTabId: 'z' }));
  assert.equal(view(), '[z] b c | *[z]');
  // Reordering is not a rename.
  setState(s => ({ openTabs: [...s.openTabs].reverse() }));
  assert.equal(view(), 'c b [z] | *[z]');
});

test('webviews, notebooks and custom editors are never drawn twice', () => {
  const { setState, view, state } = setup([tab('w', { webview: { key: 1 } })]);
  assert.equal(state().splitEditor(), false, 'una vista sola no deja un grupo vacío');
  assert.equal(view(), '*[w]');
  setState(s => ({ openTabs: [...s.openTabs, tab('a')] }));
  assert.equal(state().splitEditor(), true);
  assert.equal(view(), '[a] | *[w]');
  // Opening a shared text file with a custom editor leaves one view.
  setState({ activeTabId: 'a' });
  state().splitEditor();
  assert.equal(view(), '[a] | *w [a]');
  setState(s => ({ openTabs: s.openTabs.map(item => item.id === 'a' ? { ...item, custom: { key: 2 } } : item) }));
  assert.equal(view(), '*w [a]');
});

test('opening beside keeps what the first group shows', async () => {
  const { view, state } = setup();
  await state().openInGroup('/w/d', 'other');
  assert.equal(view(), '[a] b c | *[d]');
  await state().openInGroup('/w/b', 0, { preserveFocus: true });
  assert.equal(view(), 'a [b] c | *[d]');
  // An open document is also shown there, without leaving the other group.
  await state().openInGroup('/w/c', 1, { preserveFocus: false });
  assert.equal(view(), 'a [b] c | *[c] d');
  const empty = setup([]);
  await empty.state().openInGroup('/w/a', 'other');
  assert.equal(empty.view(), '*[a]');
});

test('closing by group respects pins, unsaved files and the other group', async () => {
  const build = allow => {
    const s = setup([tab('p', { pinned: true }), tab('a'), tab('b', { isUnsaved: true }), tab('c')], { allow });
    s.setState({ activeTabId: 'a' });
    s.state().splitEditor();
    s.state().focusGroup(0);
    return s;
  };
  let s = build();
  assert.equal(s.view(), '*p [a] b c | [a]');
  await s.state().closeGroupTabs(0, { except: 'c' });
  assert.equal(s.view(), '*p [c] | [a]');
  assert.deepEqual(s.prompts, [['b']], 'la compartida no se cierra, así que no se pregunta por ella');
  s = build();
  await s.state().closeGroupTabs(0, { savedOnly: true });
  assert.equal(s.view(), '*p [b] | [a]');
  s = build();
  await s.state().closeGroupTabs(0);
  assert.equal(s.view(), '*[p] | [a]');
  s = build(false);
  assert.equal(await s.state().closeGroupTabs(0), false);
  assert.equal(s.view(), '*p [a] b c | [a]');
});

test('joining keeps every document and the active one', () => {
  const { view, state } = setup();
  state().showInGroup('b', 'other', { move: true });
  assert.equal(view(), '[a] c | *[b]');
  state().joinEditorGroups();
  assert.equal(view(), '*a [b] c');
});

test('view columns from extensions', () => {
  assert.deepEqual([-2, -1, 0, 1, 2, 7, undefined, 'x'].map(groups.columnTarget),
    ['other', undefined, undefined, 0, 1, 1, undefined, undefined]);
});
