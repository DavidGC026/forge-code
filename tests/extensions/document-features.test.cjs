'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const { LanguageProviders } = require('../../dist-electron/extension-host/language-providers.js');
const { LanguageService } = require('../../dist-electron/extensions/application/language-service.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { Uri, Position, Range, EventEmitter } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { TextEdit } = require('../../dist-electron/extension-host/vscode-api/workspace-edit.js');
const { MarkdownString } = require('../../dist-electron/extension-host/vscode-api/language-types.js');
const { DocumentLink, Color, ColorInformation, ColorPresentation, InlayHint, InlayHintLabelPart } =
  require('../../dist-electron/extension-host/vscode-api/action-types.js');
const { safeWebLink } = require('../../dist-electron/extensions/domain/document-features.js');
const { validInput, validOutput } = require('../../dist-electron/extensions/domain/provider-validation.js');
const { LinkedEditingRanges } = require('../../dist-electron/extension-host/vscode-api/symbol-types.js');

const uri = '/w/detalles.txt';
const other = '/w/a #b.ts';
const range = new Range(0, 0, 0, 4);
const selection = { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 4 };
const position = { line: 0, character: 2 };
const web = 'https://example.invalid/guia?q=ok#parte';
function setup(t, options = {}) {
  const documents = new DocumentRegistry();
  const doc = documents.open({ uri, languageId: 'plaintext', content: 'test test', isDirty: false, version: 1 });
  const service = new LanguageService({
    version: path => documents.get(path)?.version,
    request: (owner, query) => host.provide(owner, query),
    cancel: (owner, id) => host.cancel(owner, id),
    authorise: async (_owner, target) => {
      if (![uri, other].includes(target)) throw Error('denied');
      return target;
    },
    changed() {}, ...options,
  });
  const host = new LanguageProviders({
    documents, languages: async () => ['plaintext'], warn: assert.fail,
    send: async (owner, change) => service.update(owner, change),
  });
  service.begin(['one', 'two']);
  let seq = 0;
  const ref = (index = 0) => ({ key: service.snapshot().providers[index]?.key, uri, version: 1 });
  const ask = (input = {}, sender = 7, index = 0) =>
    service.provide(sender, { ...ref(index), requestId: ++seq, input }).then(out => out?.value);
  t.after(() => host.release());
  return { api: host.api('one'), host, service, ask, ref, doc, documents };
}

test('links reject executable targets, unauthorized files and credentials before leaving main', async t => {
  const seen = [];
  const { api, service, ask, ref } = setup(t, {
    confirmWebLink: async (owner, url) => { seen.push([owner, url]); return seen.length === 2; },
  });
  const targets = ['command:doSomething', 'data:text/plain,example', 'javascript:alert(1)',
    'http://example.invalid', 'https://user@example.invalid', 'file:///tmp/elsewhere', web];
  api.registerDocumentLinkProvider('*', {
    provideDocumentLinks: () => targets.map(url => new DocumentLink(range, Uri.parse(url))),
  });
  const results = await ask();
  assert.deepEqual(results.map(item => item.uri), [web]);
  assert.equal(seen.length, 0);
  const query = { ...ref(), target: web };
  assert.equal(await service.reveal(2, query), null);
  assert.equal(await service.reveal(7, { ...query, target: 'https://other.invalid' }), null);
  assert.equal(await service.reveal(7, query), null);
  assert.equal(await service.reveal(7, query), web);
  assert.deepEqual(seen, [['one', web], ['one', web]]);
  for (const item of ['https:///invalido','https://@site.invalid','https://x\\y.invalid','https://x\nsite.invalid',
    'https://u:p@example.invalid', 'ftp://example.invalid', 'https://site.invalid/' + 'x'.repeat(8192)]) {
    assert.equal(safeWebLink(item), false);
  }
});

test('a text change while reviewing an external link revokes its permission', async t => {
  const { api, ask, service, ref } = setup(t, {
    confirmWebLink: async () => { service.invalidate(uri); return true; },
  });
  api.registerDocumentLinkProvider('*', { provideDocumentLinks: () => [new DocumentLink(range, Uri.parse(web))] });
  await ask();
  assert.equal(await service.reveal(7, { ...ref(), target: web }), null);
});

test('lazy links keep object identity, owner and local anchors without sharing tickets across senders', async t => {
  const { api, host, ask, service, ref } = setup(t);
  const item = new DocumentLink(range);
  let calls = 0;
  api.registerDocumentLinkProvider('*', {
    provideDocumentLinks: () => [item],
    async resolveDocumentLink(original) {
      calls++;
      await Promise.resolve();
      assert.equal(currentExtension(), 'one');
      assert.equal(original, item);
      original.target = Uri.file(other).with({ fragment: 'L12:9' });
      return original;
    },
  });
  host.api('two').registerDocumentLinkProvider('*', { provideDocumentLinks: assert.fail, resolveDocumentLink: assert.fail });
  const handle = (await ask())[0].handle;
  assert.equal(calls, 0);
  assert.equal(await ask({ resolve: handle }, 8), undefined);
  assert.equal(await ask({ resolve: handle }, 7, 1), undefined);
  const [resolved] = await ask({ resolve: handle });
  assert.equal(calls, 1);
  assert.equal(resolved.uri, other);
  assert.equal(resolved.selection.startLine, 11);
  assert.equal(resolved.selection.startCharacter, 8);
  assert.equal(await service.reveal(7, { ...ref(), target: other }), other);
  service.close(7);
  assert.equal(await ask({ resolve: handle }), undefined);
});

test('color providers receive actual Color objects, the document and a range for the presentation', async t => {
  const { api, ask, doc } = setup(t);
  const color = new Color(1, 0.25, 0.75, 0.5);
  api.registerColorProvider('*', {
    provideDocumentColors: () => [new ColorInformation(range, color),
      new ColorInformation(range, new Color(-1, 0, NaN, 1))],
    provideColorPresentations(input, context, token) {
      assert.deepEqual(input, color);
      assert.equal(input instanceof Color, true);
      assert.equal(context.document, doc);
      assert.equal(context.range.isEqual(range), true);
      assert.equal(token.isCancellationRequested, false);
      const item = new ColorPresentation('rgba(255,64,191,0.5)');
      item.textEdit = TextEdit.replace(range, item.label);
      item.additionalTextEdits = [TextEdit.insert(new Position(0, 9), ' color')];
      return [item];
    },
  });
  const list = await ask();
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].color.alpha, 0.5);
  const result = await ask({ range: selection, color: list.items[0].color });
  assert.equal(result.phase, 'presentations');
  assert.equal(result.items[0].edit.newText, result.items[0].label);
  assert.equal(result.items[0].additional[0].startCharacter, 9);
  assert.equal(await ask({ color }), undefined);
  assert.equal(await ask({ color: { ...color, red: 2 }, range: selection }), undefined);
  assert.equal(validOutput('colors', { kind: 'colors', value: { phase: 'list', items: [{ range: selection, color: {} }] } }), false);
});

test('inlay resolution handles label parts, strips commands and images, and expires on refresh', async t => {
  const { api, ask, ref } = setup(t);
  const changes = new EventEmitter();
  const part = new InlayHintLabelPart('units:');
  part.command = { title: 'do not run', command: 'forbidden', arguments: [() => 'host'] };
  part.tooltip = new MarkdownString('![image](https://example.invalid)');
  const item = new InlayHint(new Position(0, 0), [part], 2);
  item.paddingRight = true;
  let count = 0;
  api.registerInlayHintsProvider('*', {
    onDidChangeInlayHints: changes.event,
    provideInlayHints(d, r) {
      assert.equal(r.isEqual(range), true);
      return [item];
    },
    resolveInlayHint(original) {
      assert.equal(original, item);
      count++;
      item.tooltip = 'resolved';
      item.textEdits = [TextEdit.insert(item.position, 'units: ')];
      return item;
    },
  });
  const [hint] = await ask({ range: selection });
  assert.equal(count, 0);
  assert.equal(hint.paddingRight, true);
  assert.deepEqual(hint.label, [{ label: 'units:', tooltip: '[image](https://example.invalid)' }]);
  const [resolved] = await ask({ resolve: hint.handle });
  assert.equal(resolved.tooltip, 'resolved');
  assert.equal(resolved.edits[0].newText, 'units: ');
  const key = ref().key;
  changes.fire();
  assert.notEqual(ref().key, key);
  assert.equal(await ask({ resolve: hint.handle }), undefined);
  assert.equal(count, 1);
  assert.equal(validInput('inlays', {}), false);
  assert.equal(validInput('inlays', { resolve: 0 }), false);
  assert.equal(validInput('hover', { position, resolve: 1 }), false);
});

test('linked editing transfers only the ranges and never compiles a provider regex in the renderer', async t => {
  const { api, ask } = setup(t);
  api.registerLinkedEditingRangeProvider('*', {
    provideLinkedEditingRanges(d, p) {
      assert.equal(p.character, 2);
      return new LinkedEditingRanges([range, new Range(0, 5, 0, 9)], /[a-z]+/);
    },
  });
  const result = await ask({ position });
  assert.equal(result.length, 2);
  assert.equal(result[1].startCharacter, 5);
  assert.equal(result.wordPattern, undefined);
  assert.equal(validOutput('linked', { kind: 'linked', value: Array(257).fill(selection) }), false);
});

test('refreshing decorations while the HTTPS prompt is open preserves a still-valid target', async t => {
  const { api, ask, service, ref } = setup(t, {
    confirmWebLink: async () => { await ask(); return true; },
  });
  api.registerDocumentLinkProvider('*', { provideDocumentLinks: () => [new DocumentLink(range, Uri.parse(web))] });
  await ask();
  assert.equal(await service.reveal(7, { ...ref(), target: web }), web);
});

test('completion resolution is lazy and keeps the original item, owner, sender and revision', async t => {
  const { api, host, ask, service } = setup(t);
  const item = {
    label: { label: 'test', detail: '()', description: 'util' }, tags: [1], keepWhitespace: true,
    range: { inserting: new Range(0, 0, 0, 2), replacing: range }, privateField: () => 'ayuda',
  };
  let calls = 0;
  api.registerCompletionItemProvider('*', {
    provideCompletionItems: () => [item],
    async resolveCompletionItem(original, token) {
      assert.equal(original, item);
      assert.equal(currentExtension(), 'one');
      assert.equal(token.isCancellationRequested, false);
      calls++;
      original.documentation = original.privateField();
      original.additionalTextEdits = [TextEdit.insert(new Position(0, 0), 'import ayuda\n')];
      return original;
    },
  });
  host.api('two').registerCompletionItemProvider('*', {
    provideCompletionItems: assert.fail, resolveCompletionItem: assert.fail,
  });
  const first = (await ask({ position })).items[0];
  assert.equal(first.labelDetail, '()');
  assert.equal(first.description, 'util');
  assert.equal(first.keepWhitespace, true);
  assert.equal(first.deprecated, true);
  assert.equal(first.range.endCharacter, 2);
  assert.deepEqual(first.replaceRange, selection);
  assert.equal(first.privateField, undefined);
  assert.equal(calls, 0);
  const input = { resolve: first.handle };
  assert.equal(await ask(input, 8), undefined);
  assert.equal(await ask(input, 7, 1), undefined);
  const resolved = (await ask(input)).items[0];
  assert.equal(resolved.documentation, 'ayuda');
  assert.equal(resolved.additionalEdits[0].newText, 'import ayuda\n');
  assert.equal(resolved.handle, undefined);
  service.invalidate(uri);
  assert.equal(await ask(input), undefined);
  assert.equal(calls, 1);
});

test('a cancelled completion resolution cannot add an import after a change', async t => {
  const { api, ask, service } = setup(t);
  let cancelled = false;
  api.registerCompletionItemProvider('*', {
    provideCompletionItems: () => [{ label: 'word' }],
    resolveCompletionItem: (item, token) => new Promise(resolve => {
      token.onCancellationRequested(() => { cancelled = true; resolve(item); });
    }),
  });
  const { handle } = (await ask({ position })).items[0];
  const waiting = ask({ resolve: handle });
  service.invalidate(uri);
  assert.equal(await waiting, undefined);
  assert.equal(cancelled, true);
});

test('simple completion providers allocate no handle and reject malformed resolutions', async t => {
  const { api, ask } = setup(t);
  api.registerCompletionItemProvider('*', {
    provideCompletionItems: () => [{ label: 'test', range: { inserting: range, replacing: new Range(0, 1, 0, 8) } }],
  });
  const item = (await ask({ position })).items[0];
  assert.equal(item.replaceRange, undefined);
  assert.equal(item.handle, undefined);
  assert.equal(validInput('completion', { resolve: -1 }), false);
  for (const data of [{ handle: 0 }, { labelDetail: {} }, { replaceRange: {} }, { additionalEdits: 1 }]) {
    assert.equal(validOutput('completion', { kind: 'completion', value: { items: [{ ...item, ...data }] } }), false);
  }
});
