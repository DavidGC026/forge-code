'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const { LanguageProviders } = require('../../dist-electron/extension-host/language-providers.js');
const { LanguageService } = require('../../dist-electron/extensions/application/language-service.js');
const { validInput, validOutput } = require('../../dist-electron/extensions/domain/provider-validation.js');
const { Uri, Range } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { Location } = require('../../dist-electron/extension-host/vscode-api/diagnostics.js');
const { DocumentSymbol, SymbolInformation } = require('../../dist-electron/extension-host/vscode-api/symbol-types.js');
const { serializeProviderOutput } = require('../../dist-electron/extension-host/vscode-api/language-output.js');
const { combineSymbols } = require('../../src/extensions/language/outline.ts');

const uri = '/w/origen.txt';
const dest = '/w/definición #1.ts';
const range = new Range(0, 0, 0, 7);
const position = { line: 0, character: 2 };
function setup(t, authorise) {
  const documents = new DocumentRegistry();
  documents.open({ uri, languageId: 'plaintext', content: 'destino', version: 1, isDirty: false });
  const service = new LanguageService({
    version: file => documents.get(file)?.version,
    request: (owner, q) => providers.provide(owner, q),
    cancel: (owner, id) => providers.cancel(owner, id),
    changed() {}, authorise,
  });
  const providers = new LanguageProviders({
    documents, send: async (owner, change) => service.update(owner, change),
    languages: async () => ['plaintext'], warn() {},
  });
  service.begin(['a']);
  t.after(() => providers.release());
  const query = () => ({ key: service.snapshot().providers[0].key, uri, version: 1, requestId: 42, input: { position } });
  return { documents, service, api: providers.api('a'), query };
}

test('references retain order, use UTF-16 selection links and check each distinct file once', async t => {
  const paths = [];
  const { service, api, query } = setup(t, async (owner, target) => {
    assert.equal(owner, 'a');
    paths.push(target);
    if (target !== dest) throw Error('denied');
    return target;
  });
  api.registerReferenceProvider('*', {
    provideReferences(doc, pos, ctx) {
      assert.equal(pos.character, 2);
      assert.equal(ctx.includeDeclaration, false);
      return [
        { targetUri: Uri.file(dest), targetRange: range, targetSelectionRange: new Range(0, 2, 0, 7),
          originSelectionRange: range },
        new Location(Uri.parse('https://example.invalid'), range),
        new Location(doc.uri, range), new Location(Uri.file('/other/outside.txt'), range),
        new Location(Uri.file(dest), range),
      ];
    },
  });
  const result = await service.provide(7, { ...query(), input: { position, includeDeclaration: false } });
  assert.deepEqual(result.value.map(r => r.uri), [dest, uri, dest]);
  assert.equal(result.value[0].selection.startCharacter, 2);
  assert.equal(result.value[0].origin.endCharacter, 7);
  assert.deepEqual(paths.sort(), ['/other/outside.txt', dest]);
});

test('opening a target checks the same window, source, version, owner, generation and current disk policy', async t => {
  let allow = true;
  const { service, api, query } = setup(t, async (owner, target) => {
    if (owner !== 'a' || !allow || target !== dest) throw Error('denied');
    return '/w/real.ts';
  });
  api.registerDefinitionProvider('*', { provideDefinition: () => new Location(Uri.file(dest), range) });
  const q = { ...query(), target: dest };
  assert.equal(await service.reveal(7, q), null);
  await service.provide(7, query());
  assert.equal(await service.reveal(7, q), '/w/real.ts');
  assert.equal(await service.reveal(8, q), null);
  for (const override of [{ uri: dest }, { target: uri }, { version: 2 }, { key: q.key + 1 }]) {
    assert.equal(await service.reveal(7, { ...q, ...override }), null);
  }
  allow = false;
  assert.equal(await service.reveal(7, q), null);
  allow = true;
  service.invalidate(uri);
  assert.equal(await service.reveal(7, q), null);
  await service.provide(7, query());
  service.close(7);
  assert.equal(await service.reveal(7, q), null);
  await service.provide(7, query());
  service.begin(['a']);
  assert.equal(await service.reveal(7, q), null);
});

test('revocation during a pending path check discards both its answer and the permission to open it', async t => {
  let finish, started;
  const waiting = new Promise(resolve => { started = resolve; });
  const { service, api, query } = setup(t, () => new Promise(resolve => { finish = resolve; started(); }));
  const subscription = api.registerDefinitionProvider('*', { provideDefinition: () => new Location(Uri.file(dest), range) });
  const q = query();
  const pending = service.provide(7, q);
  await waiting;
  subscription.dispose();
  finish(dest);
  assert.equal(await pending, null);
  assert.equal(await service.reveal(7, { ...q, target: dest }), null);
});

test('remote targets preserve SSH authority and oversized searches bound parallel authorization', async t => {
  let active = 0, maximum = 0;
  const { service, api, query } = setup(t, async (_owner, target) => {
    maximum = Math.max(maximum, ++active);
    await Promise.resolve();
    active--;
    return target;
  });
  api.registerImplementationProvider('*', {
    provideImplementation: () => Array.from({ length: 180 }, (_, i) =>
      new Location(Uri.from({ scheme: 'ssh', authority: 'server', path: '/work/a ' + i }), range)),
  });
  const result = await service.provide(7, query());
  assert.equal(maximum, 8);
  assert.equal(result.value.length, 128);
  assert.equal(result.value[0].uri, 'ssh://server/work/a%200');
});

test('symbol outlines merge native and extension entries, preserving details and the selection', () => {
  const block = new DocumentSymbol('A', 'class', 4, new Range(0, 0, 4, 0), new Range(0, 6, 0, 7));
  block.children.push(new DocumentSymbol('b', '', 5, new Range(1, 0, 1, 9), new Range(1, 2, 1, 3)));
  const outside = new SymbolInformation('outside', 4, '', new Location(Uri.file(dest), range));
  const flat = new SymbolInformation('other', 4, 'x', new Location(Uri.file(uri), new Range(3, 0, 3, 5)));
  const output = serializeProviderOutput('symbols', [block, flat, outside], uri);
  assert.equal(validOutput('symbols', output), true);
  assert.equal(output.value.length, 2);
  assert.equal(output.value[1].container, 'x');
  const entries = combineSymbols([{ name: 'A', startLine: 1, startColumn: 7, depth: 0, kind: 5, endLine: 5 },
    { name: 'n', startLine: 3, startColumn: 1, depth: 0, kind: 5, endLine: 3 }],
  [output.value, output.value]);
  assert.deepEqual(entries.map(n => [n.name, n.depth]), [['A', 0], ['b', 1], ['n', 0], ['other', 0]]);
  assert.equal(entries[0].kind, 5);
  assert.equal(entries[0].selectionEndColumn, 8);
});

test('navigation validates input, malformed spans and recursive provider data within fixed limits', () => {
  const loop = new DocumentSymbol('A', '', 4, range, range);
  loop.children = [loop];
  const symbols = serializeProviderOutput('symbols', [loop]);
  assert.equal(validOutput('symbols', symbols), true);
  assert.equal(combineSymbols([], [symbols.value]).length, 1);
  const parent = { range };
  parent.parent = parent;
  assert.equal(serializeProviderOutput('selections', [parent]).value[0].length, 64);
  assert.equal(validInput('selections', { positions: [position] }), true);
  for (const positions of [[], [{}], [null], Array(257).fill(position)]) {
    assert.equal(validInput('selections', { positions }), false);
  }
  assert.equal(validInput('references', { position, includeDeclaration: 'true' }), false);
  assert.equal(validOutput('folding', { kind: 'folding', value: [{ start: 1, end: 0 }] }), false);
  assert.equal(validOutput('highlights', { kind: 'highlights', value: [{ range: {}, kind: 2 }] }), false);
  assert.equal(validOutput('definition', { kind: 'definition', value: [{ uri: dest, range: {} }] }), false);
});

test('slow extension searches never block the LSP, and late results cannot replace the next tab', async () => {
  const { streamSymbols } = require('../../src/extensions/language/outline.ts');
  const controller = new AbortController();
  const snapshots = [];
  let finish;
  const slow = new Promise(resolve => { finish = resolve; });
  const done = streamSymbols(controller.signal, Promise.resolve([
    { name: 'early', startLine: 1, startColumn: 1, endLine: 1, depth: 0, kind: 1 },
  ]), [slow, Promise.reject(Error('stopped'))], symbols => snapshots.push(symbols.map(s => s.name)));
  await Promise.resolve();
  assert.deepEqual(snapshots, [['early']]);
  controller.abort();
  finish(serializeProviderOutput('symbols', [new DocumentSymbol('late', '', 4, range, range)]).value);
  await done;
  assert.deepEqual(snapshots, [['early']]);
});

test('workspace symbols work without a document, resolve the original identity and check both locations', async t => {
  let trusted = true;
  const { documents, service, api, query } = setup(t, async (_, file) => trusted && file === dest ? dest : '');
  documents.close(uri);
  const original = { name: 'MiClase', kind: 4, location: { uri: Uri.file(dest) }, privateData: 'internal' };
  let resolutions = 0;
  api.registerWorkspaceSymbolProvider({
    provideWorkspaceSymbols(text, token) {
      assert.equal(text, 'Mi');
      assert.ok(!token.isCancellationRequested);
      return [original, { ...original, location: { uri: Uri.file('/other.ts') } }];
    },
    resolveWorkspaceSymbol(input) {
      assert.equal(input, original);
      resolutions++;
      return { ...input, location: new Location(input.location.uri, range) };
    },
  });
  const start = { ...query(), input: { search: 'Mi' }, uri: '', version: 0 };
  assert.equal(await service.provide(7, { ...start, uri, version: 1 }), null);
  const found = await service.provide(7, start);
  assert.equal(found.value.length, 1);
  assert.ok(!JSON.stringify(found).includes('internal'));
  const [row] = found.value;
  const lookup = { ...start, input: { resolve: row.handle } };
  assert.equal(await service.provide(8, lookup), null);
  assert.equal(resolutions, 0);
  const [result] = (await service.provide(7, lookup)).value;
  assert.equal(resolutions, 1);
  assert.equal(result.range.endCharacter, 7);
  const reveal = { ...start, target: row.uri };
  assert.equal(await service.reveal(7, reveal), dest);
  trusted = false;
  assert.equal(await service.reveal(7, reveal), null);
  assert.deepEqual((await service.provide(7, lookup)).value, []);
  service.close(7);
  assert.equal(await service.provide(7, lookup), null);
});

test('call hierarchy follows original items in both directions, with scoped references and cancellation', async t => {
  const { documents, service, api, query } = setup(t, async (_, file) => file);
  const { CallHierarchyItem, CallHierarchyOutgoingCall, CallHierarchyIncomingCall } =
    require('../../dist-electron/extension-host/vscode-api/symbol-types.js');
  const root = new CallHierarchyItem(5, 'original', 'main', Uri.file(uri), range, range);
  const next = new CallHierarchyItem(5, 'next', 'file', Uri.file(dest), range, range);
  api.registerCallHierarchyProvider('plaintext', {
    prepareCallHierarchy(doc, p) { return p.character === 2 && doc.fileName === uri ? root : null; },
    provideCallHierarchyOutgoingCalls(item) {
      return item === root ? [new CallHierarchyOutgoingCall(next, [range, range])] : [];
    },
    provideCallHierarchyIncomingCalls(item) {
      return item === next ? [new CallHierarchyIncomingCall(root, [range])] : [];
    },
  });
  const [first] = (await service.provide(91, query())).value;
  assert.equal(await service.reveal(91, { ...query(), target: uri }), uri);
  const expand = (item, relation) => service.provide(91, { ...query(), input: { resolve: item.handle, relation } });
  assert.equal(await expand(first, 'supertypes'), null);
  const [child] = (await expand(first, 'outgoing')).value;
  assert.equal(child.uri, dest);
  assert.equal(child.fromRanges.length, 2);
  assert.equal((await expand(child, 'incoming')).value[0].name, 'original');
  documents.change(uri, { content: 'new', version: 2 });
  assert.equal(await expand(child, 'incoming'), null);
});

test('type graph validates the direction and cancels in-flight queries after disposal', async t => {
  const { service, api, query } = setup(t, async (_, file) => file);
  const { TypeHierarchyItem } = require('../../dist-electron/extension-host/vscode-api/symbol-types.js');
  const item = new TypeHierarchyItem(4, 'T', 'main', Uri.file(uri), range, range);
  let cancelled = false;
  const sub = api.registerTypeHierarchyProvider('*', {
    prepareTypeHierarchy: () => [item],
    provideTypeHierarchySupertypes: node => node === item ? [item] : [],
    provideTypeHierarchySubtypes: (_, token) => new Promise(done => token.onCancellationRequested(() => {
      cancelled = true;
      done([item]);
    })),
  });
  const [root] = (await service.provide(1, query())).value;
  const start = query();
  const expand = relation => service.provide(1, { ...start, input: { resolve: root.handle, relation } });
  assert.equal((await expand('supertypes')).value[0].name, 'T');
  const pending = expand('subtypes');
  sub.dispose();
  assert.equal(await pending, null);
  assert.equal(cancelled, true);
  assert.equal(await expand('supertypes'), null);
});

test('project search rejects oversized or ambiguous requests and malformed graph edges', () => {
  assert.ok(validInput('workspaceSymbols', { search: '' }));
  assert.ok(!validInput('workspaceSymbols', { search: 'x'.repeat(513) }));
  assert.ok(!validInput('workspaceSymbols', { search: 'x', resolve: 9 }));
  assert.ok(!validInput('typeHierarchy', { resolve: 7, relation: 'incoming' }));
  assert.ok(!validInput('callHierarchy', { resolve: 2, position }));
  const span = { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 0 };
  const valid = item => validOutput('callHierarchy', { kind: 'callHierarchy', value: [
    { name: 'f', detail: '', kind: 5, uri, range: span, handle: 1, ...item },
  ] });
  assert.ok(valid({ fromRanges: [span] }));
  assert.ok(!valid({ fromRanges: [null] }));
  assert.ok(!valid({ handle: -1 }));
  assert.ok(!valid({ name: 'x'.repeat(513) }));
});
