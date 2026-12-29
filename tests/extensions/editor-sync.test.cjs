'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const sync = require('../../src/extensions/documentSync.ts');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const { EditorRegistry } = require('../../dist-electron/extension-host/editor-registry.js');

test('the editor hook publishes a new document before its first editor layout', () => {
  const documents = new DocumentRegistry();
  const editors = new EditorRegistry(documents);
  const documentSyncService = new sync.DocumentSyncService({ send: event => {
    if (event.kind === 'open') documents.open(event.document);
    if (event.kind === 'close') documents.close(event.uri);
  } });
  const editorSyncService = new sync.EditorSyncService({ send: layout => editors.sync(layout.editors, layout.activeUri) });
  const effects = [];
  const store = {
    openTabs: [{ id: 'tab', path: '/w/hello.ts', language: 'typescript', content: 'dirty user buffer', isUnsaved: true }],
    activeTabId: 'tab', updateTabContent() {}, openFilePath() {},
  };
  // Run the production hook's effects without a browser. React/store/LSP
  // are seams; document/editor synchronization and host registries are real.
  const source = fs.readFileSync(path.resolve(__dirname, '../../src/components/Editor/useEditorSync.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const dependencies = {
    react: { useCallback: callback => callback, useEffect: effect => effects.push(effect), useRef: current => ({ current }) },
    '../../store': { useStore: selector => selector(store) },
    '../../lsp/client': { lspClient: {}, getLspLanguageId: () => null },
    '../../extensions/registry': { documentSyncService, editorSyncService },
    '../../extensions/documentSync': sync,
    '../../extensions/virtualDocuments': require('../../src/extensions/virtualDocuments.ts'),
  };
  const exports = {};
  new Function('require', 'exports', 'window', compiled)(name => {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, exports, {});
  exports.useEditorSync({ current: null });
  for (const effect of effects) effect();
  assert.equal(editors.activeTextEditor.document.fileName, '/w/hello.ts');
  assert.equal(editors.activeTextEditor.document.getText(), 'dirty user buffer');
  assert.equal(editors.activeTextEditor.document, documents.textDocuments[0]);
  assert.equal(editors.visibleTextEditors.length, 1);
  documentSyncService.reset(); editors.dispose(); documents.dispose();
});

test('active editor options follow Monaco, fire on changes and reset invalid widths', () => {
  const documents = new DocumentRegistry();
  const editors = new EditorRegistry(documents);
  const uri = '/w/test.java';
  documents.open({ uri, languageId: 'java', version: 1, content: 'class T {}', isDirty: false });
  const update = options => {
    const { editors: states } = sync.buildEditorLayout([{ path: uri }], uri, {}, { [uri]: options });
    editors.sync(states, uri);
  };
  const changes = [];
  editors.onDidChangeTextEditorOptions(event => changes.push(event.options));
  update({ insertSpaces: false, tabSize: 8, indentSize: 4 });
  assert.equal(editors.activeTextEditor.options.insertSpaces, false);
  assert.equal(editors.activeTextEditor.options.tabSize, 8);
  update({ insertSpaces: true, tabSize: 2, indentSize: 2 });
  update({ insertSpaces: true, tabSize: -4, indentSize: Infinity });
  assert.deepEqual(changes, [{ insertSpaces: true, tabSize: 2, indentSize: 2 }]);
  editors.dispose();
});

test('panels in tabGroups mirror the UI without exposing grants, cell data or treating a panel as text', async () => {
  const { HostTabs } = require('../../dist-electron/extension-host/vscode-api/tab-groups.js');
  const { OwnedEvents } = require('../../dist-electron/extension-host/vscode-api/owned-events.js');
  const { validPanel } = require('../../dist-electron/extensions/domain/editor-tabs.js');
  const inputs = require('../../dist-electron/extension-host/vscode-api/tab-inputs.js');
  const documents = new DocumentRegistry();
  const editors = new EditorRegistry(documents);
  const tabs = new HostTabs(documents);
  const events = new OwnedEvents();
  const closed = [], changes = [];
  const api = tabs.api('test', events, uri => { closed.push(uri); return true; });
  api.onDidChangeTabs(e => changes.push(e));
  const uri = '/w/a.js';
  documents.open({ uri, languageId: 'javascript', version: 1, content: 'excluded', isDirty: false });
  const layout = sync.buildEditorLayout([{ path: uri }], uri, {}, {});
  const items = [
    { id: '1', name: 'a.js', path: uri },
    { id: '2', name: 'Chat', webview: { type: 'chat.main', token: 'excluded' } },
    { id: '3', name: 'Diff', path: uri, gitDiff: { staged: true, original: 'excluded' } },
    { id: '4', name: 'Draw', path: '/w/a.xy', custom: { type: 'draw' }, isUnsaved: false },
    { id: '5', name: 'Book', path: '/w/a.nb', notebook: { type: 'nb', dirty: false, cells: ['excluded'] } },
  ];
  function send(active) {
    const next = sync.withPanelTabs(layout, items, active);
    assert.equal(JSON.stringify(next).includes('excluded'), false);
    for (const { panel } of next.editors.slice(1)) assert.equal(validPanel(panel), true);
    next.editors.push({ uri: 'forge-tab:invalid', panel: { ...next.editors[4].panel, file: 'ssh://%zz/test' } });
    tabs.sync(next.editors, next.activeUri);
    editors.sync(next.editors, next.activeUri);
  }
  send('2');
  const group = api.activeTabGroup;
  const [text, chat, diff, custom, book] = group.tabs;
  assert.equal(group.tabs.length, 5);
  assert.equal(group.activeTab, chat);
  assert.equal(editors.activeTextEditor, undefined);
  assert.ok(text.input instanceof inputs.TabInputText);
  assert.ok(chat.input instanceof inputs.TabInputWebview);
  assert.equal(chat.input.viewType, 'chat.main');
  assert.ok(diff.input instanceof inputs.TabInputTextDiff);
  assert.equal(diff.input.original.query, 'ref=HEAD');
  assert.equal(diff.input.modified.query, 'ref=index');
  assert.ok(custom.input instanceof inputs.TabInputCustom);
  assert.ok(book.input instanceof inputs.TabInputNotebook);
  items[1].name = 'New chat';
  items[4].notebook.dirty = true;
  send('1');
  assert.equal(group.tabs[1], chat);
  assert.equal(chat.label, 'New chat');
  assert.equal(book.isDirty, true);
  assert.equal(changes.at(-1).opened.length, 0);
  assert.ok(changes.at(-1).changed.includes(book));
  assert.equal(editors.activeTextEditor.document.fileName, uri);
  assert.equal(await api.close(group), false);
  assert.deepEqual(closed, []);
  assert.equal(validPanel({ kind: 'webview', type: 'x', dirty: true, label: 'bad\n' }), false);
  assert.equal(validPanel({ kind: 'notebook', type: 'x', dirty: false, label: 'a' }), false);
  events.release(); tabs.dispose(); editors.dispose(); documents.dispose();
});
