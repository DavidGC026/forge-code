'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const { LanguageProviders } = require('../../dist-electron/extension-host/language-providers.js');
const { LanguageService } = require('../../dist-electron/extensions/application/language-service.js');
const { Range, EventEmitter } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { SemanticTokensLegend, SemanticTokensBuilder, SemanticTokens, SemanticTokensEdit, SemanticTokensEdits } =
  require('../../dist-electron/extension-host/vscode-api/semantic-types.js');
const { applyTokenEdits } = require('../../dist-electron/extension-host/semantic-session.js');
const { validLegend, validSemanticData, readSemanticScopes } = require('../../dist-electron/extensions/domain/semantic-tokens.js');
const { validInput, validOutput } = require('../../dist-electron/extensions/domain/provider-validation.js');
const { convertVsCodeTheme, semanticPalette, semanticMapping } = require('../../src/extensions/themePalette.ts');

const legend = new SemanticTokensLegend(['factory', 'variable', 'class'], ['static', 'declaration']);
const uri = '/w/a.mirador';
function setup(t) {
  const documents = new DocumentRegistry();
  const doc = documents.open({ uri, content: 'crear 🚀x\r\nusar x', languageId: 'mirador', version: 1, isDirty: false });
  const service = new LanguageService({
    version: path => documents.get(path)?.version,
    request: (owner, q) => host.provide(owner, q),
    cancel: (owner, id) => host.cancel(owner, id), changed() {},
  });
  const host = new LanguageProviders({
    documents, warn: assert.fail, languages: async () => ['mirador'],
    send: async (owner, update) => service.update(owner, update),
  });
  t.after(() => host.release());
  service.begin(['a', 'b']);
  let seq = 1;
  const request = (input = {}, index = 0) => service.provide(2, {
    key: service.snapshot().providers[index].key, uri, version: doc.version, input, requestId: seq++,
  }).then(out => out?.value);
  return { service, documents, doc, host, api: host.api('a'), request };
}

test('token builder sorts inputs and encodes relative UTF-16 positions with a modifier bitset', () => {
  const builder = new SemanticTokensBuilder(legend);
  builder.push(1, 5, 1, 1);
  builder.push(new Range(0, 8, 0, 9), 'factory', ['declaration', 'static']);
  builder.push(0, 0, 5, 2);
  const result = builder.build('v1');
  assert.ok(result instanceof SemanticTokens);
  assert.deepEqual(result.data, new Uint32Array([0, 0, 5, 2, 0, 0, 8, 1, 0, 3, 1, 5, 1, 1, 0]));
  assert.equal(result.resultId, 'v1');
  assert.throws(() => builder.push(new Range(1, 0, 1, 1), 'unsupported'), RangeError);
  assert.throws(() => builder.push(new Range(0, 0, 0, 1), 'factory', ['unknown']), RangeError);
  assert.throws(() => builder.push(new Range(0, 0, 1, 1), 'factory'), TypeError);
  assert.throws(() => builder.push(-1, 0, 1, 0), RangeError);
  builder.push(0, 1, 3, 0);
  assert.throws(() => builder.build(), RangeError);
});

test('semantic validation rejects bad legends, malformed packets and invalid lengths or positions', () => {
  for (const bad of [undefined, {}, new SemanticTokensLegend([]), new SemanticTokensLegend(['x', 'x']),
    new SemanticTokensLegend(['x'], Array.from({ length: 33 }, (_, i) => 'mod' + i)), new SemanticTokensLegend(['[x]'])]) {
    assert.equal(validLegend(bad), false);
  }
  for (const data of [[1], [0, 0, 0, 0, 0], [0, 0, 1, 3, 0], [0, 0, 1, 0, 4],
    [0, 0, 4, 0, 0, 0, 2, 3, 0, 0], [0, 0, -5, 0, 0], [0, NaN, 1, 0, 0], [2 ** 31, 0, 1, 0, 0]]) {
    assert.equal(validOutput('semantic', { kind: 'semantic', value: { data } }, legend), false);
  }
  assert.equal(validSemanticData([0, 4, 3, 0, 0], legend, () => 6), false);
  assert.equal(validInput('semantic', { previous: 'extension-id' }), false);
  assert.equal(validInput('semanticRange', {}), false);
});

test('delta offsets index integers in the previous array, even when edits are out of order', () => {
  const original = new Uint32Array([0, 1, 4, 2, 0, 1, 3, 2, 0, 0]);
  const result = applyTokenEdits(original, [
    new SemanticTokensEdit(9, 1, new Uint32Array([1])), new SemanticTokensEdit(1, 1, new Uint32Array([0])),
    new SemanticTokensEdit(5, 0, new Uint32Array([0, 5, 2, 1, 3])),
  ]);
  assert.deepEqual([...result], [0, 0, 4, 2, 0, 0, 5, 2, 1, 3, 1, 3, 2, 0, 1]);
  assert.equal(original[1], 1);
  for (const changes of [[{ start: -1, deleteCount: 1 }], [{ start: 10, deleteCount: 1 }],
    [{ start: 0, deleteCount: 4 }], [{ start: 0, deleteCount: 5 }, { start: 3, deleteCount: 5 }],
    [{ start: 0, deleteCount: 0, data: [0] }]]) {
    assert.equal(applyTokenEdits(original, changes), undefined);
  }
});

test('document tokens preserve private result ids, update incrementally and recover from invalid deltas', async t => {
  const { api, request, documents } = setup(t);
  const original = new Uint32Array([0, 8, 1, 0, 2]);
  const calls = [];
  api.registerDocumentSemanticTokensProvider('mirador', {
    provideDocumentSemanticTokens(doc) {
      calls.push('full');
      return new SemanticTokens(doc.version === 1 ? original : new Uint32Array([1, 5, 1, 1, 0]), 'private');
    },
    async provideDocumentSemanticTokensEdits(doc, id) {
      await Promise.resolve();
      assert.equal(currentExtension(), 'a');
      calls.push(id);
      if (doc.version === 2) return new SemanticTokensEdits([
        new SemanticTokensEdit(2, 1, new Uint32Array([2])),
      ], 'next-private');
      return new SemanticTokensEdits([new SemanticTokensEdit(4000, 0)], 'bad');
    },
  }, legend);
  const first = await request();
  assert.notEqual(first.resultId, 'private');
  original[1] = 2;
  documents.change(uri, { version: 2, content: 'crear 🚀xx\r\nusar x' });
  const second = await request({ previous: first.resultId });
  assert.deepEqual(second.data, [0, 8, 2, 0, 2]);
  documents.change(uri, { version: 3, content: 'crear y\r\nusar x' });
  const third = await request({ previous: second.resultId });
  assert.deepEqual(third.data, [1, 5, 1, 1, 0]);
  assert.deepEqual(calls, ['full', 'private', 'next-private', 'full']);
});

test('range providers use document coordinates and reject out-of-file and out-of-line positions', async t => {
  const { api, request, doc } = setup(t);
  let data;
  api.registerDocumentRangeSemanticTokensProvider('*', {
    provideDocumentRangeSemanticTokens(current, range, token) {
      assert.equal(doc, current);
      assert.equal(range.isEqual(new Range(1, 0, 1, 6)), true);
      assert.equal(token.isCancellationRequested, false);
      return new SemanticTokens(Uint32Array.from(data));
    },
  }, legend);
  const input = { range: { startLine: 1, startCharacter: 0, endLine: 1, endCharacter: 6 } };
  data = [1, 5, 1, 1, 0];
  assert.deepEqual((await request(input)).data, data);
  for (data of [[1, 5, 2, 0, 0], [2, 0, 1, 0, 0], [1, 5, 1, 3, 0]]) assert.equal(await request(input), undefined);
});

test('refresh cancels an in-flight request and retires the previous snapshot', async t => {
  const { service, request, api } = setup(t);
  let pending;
  const changed = new EventEmitter();
  api.registerDocumentSemanticTokensProvider('*', {
    onDidChangeSemanticTokens: changed.event,
    provideDocumentSemanticTokens: () => new SemanticTokens(new Uint32Array([]), 'private'),
    provideDocumentSemanticTokensEdits(doc, id, token) { pending = token; return new Promise(() => {}); },
  }, legend);
  const first = await request();
  const key = service.snapshot().providers[0].key;
  const operation = request({ previous: first.resultId });
  changed.fire();
  assert.equal(pending.isCancellationRequested, true);
  assert.equal(await operation, undefined);
  assert.notEqual(service.snapshot().providers[0].key, key);
  assert.deepEqual((await request({ previous: first.resultId })).data, []);
});

test('theme selectors override scope fallbacks for the selected language, ignoring unknown token types', () => {
  const semanticTokenScopes = readSemanticScopes([
    { language: 'mirador', scopes: { factory: ['entity.name.function'], rejected: [null, 'bad / selector'] } },
    { scopes: null },
  ]);
  assert.equal(semanticTokenScopes.length, 1);
  assert.deepEqual(Object.keys(semanticTokenScopes[0].scopes), ['factory']);
  const theme = { id: 'test', uiTheme: 'vs-dark', data: {
    tokenColors: [{ scope: 'string.quoted', settings: { foreground: '#fed' } }],
    semanticTokenColors: { 'factory.declaration.static:mirador': { foreground: '#ab3456', bold: true },
      variable: '#abc', 'bad[]': 'wrong' },
  } };
  const ext = { themes: [theme], semanticTokenScopes };
  const raw = [0, 0, 1, 0, 3, 0, 3, 1, 1, 0];
  const fallback = semanticMapping(legend, semanticPalette([ext], 'forge-dark'));
  assert.equal(fallback.legend.tokenTypes[fallback.convert(raw, 'mirador')[3]], 'function');
  assert.equal(fallback.legend.tokenTypes[fallback.convert(raw, 'other')[3]], '');
  const styled = semanticMapping(legend, semanticPalette([ext], 'test'));
  const result = styled.convert(raw, 'mirador');
  const rules = convertVsCodeTheme(theme).rules;
  const rule = n => rules.find(r => r.token === styled.legend.tokenTypes[n]);
  assert.equal(rule(result[3]).foreground, 'ab3456');
  assert.equal(rule(result[3]).fontStyle, 'bold');
  assert.equal(rule(result[8]).foreground, 'aabbcc');
  assert.equal(rules.find(r => r.token === 'string.quoted').foreground, 'ffeedd');
  assert.equal(raw[3], 0);
  assert.equal(styled.legend.tokenTypes[styled.convert(raw, 'other')[3]], '');
  theme.data.semanticHighlighting = false;
  assert.equal(semanticPalette([ext], 'test').enabled, false);
  ext.enabled = false;
  assert.deepEqual(semanticPalette([ext], 'test'), { enabled: true, choices: [] });
});
