'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const { LanguageProviders } = require('../../dist-electron/extension-host/language-providers.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { LanguageService } = require('../../dist-electron/extensions/application/language-service.js');
const { RelativePattern } = require('../../dist-electron/extension-host/vscode-api/workspace-files.js');
const { Position, Range } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { Hover, MarkdownString, SnippetString } = require('../../dist-electron/extension-host/vscode-api/language-types.js');
const { serializeProviderOutput } = require('../../dist-electron/extension-host/vscode-api/language-output.js');

const uri = '/w/lib/x.txt';
const position = { line: 0, character: 2 };
function setup(t, override = {}) {
  const documents = new DocumentRegistry();
  const doc = documents.open({ uri, languageId: 'plaintext', content: '🚲text', version: 1, isDirty: false });
  const warnings = [];
  const service = new LanguageService({
    version: path => documents.get(path)?.version,
    request: (owner, q) => providers.provide(owner, q),
    cancel: (owner, id) => providers.cancel(owner, id),
    changed() {}, ...override,
  });
  const providers = new LanguageProviders({
    documents,
    send: async (owner, change) => service.update(owner, change),
    languages: async () => ['java', 'plaintext'],
    warn: (owner, message) => warnings.push({ owner, message }),
  });
  service.begin(['a', 'b']);
  t.after(() => providers.release());
  const api = providers.api('a');
  const query = (overrides = {}) => ({
    key: service.snapshot().providers[0]?.key, version: 1, uri, requestId: 1, input: { position }, ...overrides,
  });
  return { service, documents, doc, api, providers, warnings, query };
}

test('selectors score language, scheme and relative paths together', async t => {
  const { api, doc } = setup(t);
  assert.deepEqual(await api.getLanguages(), ['java', 'plaintext']);
  assert.equal(api.match('*', doc), 5);
  assert.equal(api.match('plaintext', doc), 10);
  assert.equal(api.match([{ language: 'javascript' }, { scheme: '*' }], doc), 5);
  assert.equal(api.match({ language: 'plaintext', scheme: 'ssh' }, doc), 0);
  assert.equal(api.match({ scheme: 'file', pattern: new RelativePattern('/w', 'lib/*.{ts,txt}') }, doc), 10);
  assert.equal(api.match({ pattern: new RelativePattern('/w2', '**/*.txt') }, doc), 0);
  assert.equal(api.match({ notebookType: '*', language: 'plaintext' }, doc), 0);
  assert.equal(api.match({}, doc), 0);
});

test('a matched hover sees the live UTF-16 position and keeps its owner across await', async t => {
  const { api, service, providers, query, doc } = setup(t);
  let seen;
  const subscription = api.registerHoverProvider('plaintext', {
    async provideHover(d, p) {
      await Promise.resolve();
      seen = [currentExtension(), d === doc, p instanceof Position, d.offsetAt(p)];
      const markup = new MarkdownString('![alt](https://example.invalid/x)');
      markup.isTrusted = true;
      return new Hover(markup, new Range(0, 2, 0, 6));
    },
  });
  const first = service.snapshot().providers[0];
  assert.equal(await providers.provide('b', { ...query(), id: first.id }), null);
  const result = await service.provide(7, query());
  assert.deepEqual(seen, ['a', true, true, 2]);
  assert.deepEqual(result.value.contents, ['[alt](https://example.invalid/x)']);
  assert.equal(result.value.range.startCharacter, 2);
  assert.equal(await service.provide(7, query({ version: 0 })), null);
  subscription.dispose();
  assert.equal(service.snapshot().providers.length, 0);
  assert.equal(await service.provide(7, query({ key: first.key })), null);
});

test('callbacks are never called for a nonmatching selector or a malformed query', async t => {
  const { api, service, query } = setup(t);
  let calls = 0;
  api.registerHoverProvider('php', { provideHover() { calls++; } });
  assert.equal(await service.provide(8, query()), null);
  api.registerHoverProvider('*', { provideHover() { calls++; } });
  const key = service.snapshot().providers.at(-1).key;
  for (const input of [null, {}, { position: { line: -1, character: 0 } },
    { position, triggerKind: {} }, { position, retrigger: 1 }, { position, triggerCharacter: 'x'.repeat(33) }]) {
    assert.equal(await service.provide(8, query({ key, input })), null);
  }
  assert.equal(calls, 0);
  assert.throws(() => api.registerHoverProvider('*', {}), TypeError);
});

test('same renderer ticket can coexist in two windows and cancellation reaches only its owner', async t => {
  const { api, service, query } = setup(t);
  const tokens = [];
  api.registerHoverProvider('*', {
    provideHover(_doc, _position, token) { tokens.push(token); return new Promise(() => {}); },
  });
  const a = service.provide(7, query());
  const b = service.provide(8, query());
  assert.equal(await service.provide(7, query()), null);
  service.cancel(7, 1);
  assert.equal(await a, null);
  assert.deepEqual(tokens.map(token => token.isCancellationRequested), [true, false]);
  service.close(8);
  assert.equal(await b, null);
  assert.equal(tokens[1].isCancellationRequested, true);
});

for (const reason of ['change', 'close', 'dispose', 'restart', 'invalidate']) {
  test('pending work resolves even for a never-settling provider on ' + reason, async t => {
    const { api, service, query, documents } = setup(t);
    let cancelled = 0;
    const sub = api.registerHoverProvider('*', {
      provideHover(_doc, _position, token) {
        token.onCancellationRequested(() => cancelled++);
        return new Promise(() => {});
      },
    });
    const pending = service.provide(8, query());
    if (reason === 'change') documents.change(uri, { version: 2, content: 'changed' });
    if (reason === 'close') documents.close(uri);
    if (reason === 'dispose') sub.dispose();
    if (reason === 'restart') service.begin(['b']);
    if (reason === 'invalidate') service.invalidate(uri);
    assert.equal(await pending, null);
    assert.equal(cancelled, 1);
  });
}

test('the broker validates owners, registrations, generations and results independently', async t => {
  let result;
  const { service, query } = setup(t, { request: async () => result });
  const definition = { id: 1, kind: 'hover', filters: [{ language: '*' }], triggers: ['.', '.'], retriggers: [] };
  const register = { op: 'register', definition };
  assert.throws(() => service.update('c', register), /generación/);
  assert.throws(() => service.update('a', { op: 'register', definition: { ...definition, filters: [{}] } }));
  service.update('a', register);
  assert.throws(() => service.update('a', register), /repetido/);
  const original = query();
  service.update('b', { op: 'dispose', id: 1 });
  assert.deepEqual(service.snapshot().providers[0].triggers, ['.']);
  for (result of [{ kind: 'format', value: [] }, { kind: 'hover', value: { contents: [3] } },
    { kind: 'hover', value: { contents: ['x'.repeat(4 * 1024 * 1024)] } }]) {
    assert.equal(await service.provide(8, original), null);
  }
  service.begin(['a']);
  service.update('a', register);
  assert.notEqual(query().key, original.key);
  result = { kind: 'hover', value: { contents: ['OK'] } };
  assert.equal(await service.provide(8, original), null);
  assert.deepEqual(await service.provide(8, query()), result);
});

test('formatting rejects invalid batches and failures only report the provider type', async t => {
  const { api, query, service, warnings } = setup(t);
  api.registerDocumentFormattingEditProvider('*', {
    provideDocumentFormattingEdits() { throw Error('private contents'); },
  });
  assert.equal(await service.provide(5, query({ input: { options: { tabSize: 2, insertSpaces: true } } })), null);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0].message, /private/);
  const edit = { range: new Range(0, 0, 0, 1), newText: 'fine' };
  assert.equal(serializeProviderOutput('format', [edit, {}]), null);
  assert.equal(serializeProviderOutput('rangeFormat', [edit, { ...edit, newText: 123 }]), null);
});

test('completion snippets escape literals, choices and nested placeholders', () => {
  const snippet = new SnippetString().appendText('$').appendPlaceholder(s => s.appendTabstop())
    .appendChoice(['a,b', 'c|d']).appendTabstop(0);
  assert.equal(snippet.value, '\\$' + '$' + '{1:$2}' + '$' + '{3|a\\,b,c\\|d|}$0');
  const result = serializeProviderOutput('completion', [{ label: 'name', insertText: snippet }]);
  assert.equal(result.value.items[0].snippet, true);
  assert.equal(result.value.items[0].text, snippet.value);
});

test('formatter selectors can use long lists of literal file extensions without expanding globs', t => {
  const { api, doc } = setup(t);
  const extensions = Array.from({ length: 90 }, (_, n) => 'type' + n).join(',');
  const filter = { scheme: 'file', pattern: '**/*.{' + extensions + ',txt,d.ts}' };
  assert.equal(api.match(filter, doc), 10);
  assert.equal(api.match({ ...filter, pattern: 'other/*.{' + extensions + ',txt}' }, doc), 0);
  assert.equal(api.match({ ...filter, pattern: '**/*.{' + extensions + '}' }, doc), 0);
});

test('formatter preference lists active owners, filters only formatters and permits built-in fallback', () => {
  const { formatterOwners, enabledProviders } = require('../../src/extensions/language/formatters.ts');
  const providers = [
    { owner: 'b.ext', kind: 'format' }, { owner: 'c.ext', kind: 'hover' },
    { owner: 'a.ext', kind: 'typeFormat' }, { owner: 'b.ext', kind: 'rangeFormat' },
  ];
  assert.deepEqual(formatterOwners(providers), ['a.ext', 'b.ext']);
  assert.deepEqual(enabledProviders(providers, 'auto'), providers);
  assert.deepEqual(enabledProviders(providers, 'b.ext'), [providers[0], providers[1], providers[3]]);
  assert.deepEqual(enabledProviders(providers, 'builtin'), [providers[1]]);
  assert.deepEqual(enabledProviders(providers, 'missing.owner'), [providers[1]]);
});
