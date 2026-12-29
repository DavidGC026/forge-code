'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const { LanguageProviders } = require('../../dist-electron/extension-host/language-providers.js');
const { LanguageService } = require('../../dist-electron/extensions/application/language-service.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { Range, EventEmitter } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { CodeActionKind, CodeAction, CodeLens } = require('../../dist-electron/extension-host/vscode-api/action-types.js');
const { Diagnostic } = require('../../dist-electron/extension-host/vscode-api/diagnostics.js');
const { WorkspaceEdit } = require('../../dist-electron/extension-host/vscode-api/workspace-edit.js');

const uri = '/project/index.js';
const other = '/project/a.js';
const range = new Range(0, 0, 0, 3);
function bridge(t) {
  const calls = [];
  const documents = new DocumentRegistry();
  for (const path of [uri, other]) documents.open({ uri: path, languageId: 'javascript', version: 1, content: 'bad', isDirty: false });
  const service = new LanguageService({
    version: path => documents.get(path)?.version,
    request: (owner, q) => providers.provide(owner, q),
    cancel: (owner, id) => providers.cancel(owner, id),
    invoke: (owner, id, handle) => providers.actions.invoke(owner, handle, id),
    changed() {},
  });
  service.begin(['a', 'b']);
  const providers = new LanguageProviders({
    documents, warn: assert.fail,
    send: async (owner, message) => service.update(owner, message),
    languages: async () => ['javascript'],
    diagnostics: () => [new Diagnostic(range, 'fix'), new Diagnostic(new Range(3, 0, 3, 7), 'elsewhere')],
    execute: async (id, args, owner) => calls.push([currentExtension(), id, args[0].value(), owner]),
    apply: async (owner, payload) => { calls.push([owner, payload]); return true; },
  });
  const api = providers.api('a');
  const request = async (only, selected = 0) => {
    const entry = service.snapshot().providers[selected];
    const base = { uri, key: entry.key, version: 1 };
    const result = await service.provide(7, {
      ...base, requestId: 9, input: {
        range: { startLine: 0, startCharacter: 1, endLine: 0, endCharacter: 1 }, only, triggerKind: 1,
      },
    });
    assert.ok(result);
    return { value: result.value, ticket: { ...base, handle: result.value[0]?.handle } };
  };
  t.after(() => providers.release());
  return { calls, service, api, request, documents, providers };
}

test('code action kinds respect hierarchy and element boundaries', () => {
  const kind = CodeActionKind.SourceFixAll.append('eslint');
  assert.equal(kind.value, 'source.fixAll.eslint');
  assert.equal(CodeActionKind.Source.contains(kind), true);
  assert.equal(kind.intersects(CodeActionKind.Source), true);
  assert.equal(CodeActionKind.Empty.contains(kind), true);
  assert.equal(kind.contains(CodeActionKind.Source), false);
  assert.equal(CodeActionKind.QuickFix.intersects(new CodeActionKind('quickfix2')), false);
});

test('an explicit quick fix resolves on selection and uses the original diagnostics and workspace versions', async t => {
  const { api, calls, service, request } = bridge(t);
  const seen = [];
  api.registerCodeActionsProvider('javascript', {
    provideCodeActions(doc, selection, ctx) {
      seen.push([ctx.triggerKind, ctx.only?.value, ctx.diagnostics.map(d => d.message), selection.start.character]);
      return [new CodeAction('Repair', CodeActionKind.QuickFix), new CodeAction('Refactor', CodeActionKind.Refactor)];
    },
    async resolveCodeAction(action) {
      action.edit = new WorkspaceEdit();
      action.edit.replace(uri, range, 'ok');
      action.command = { command: 'after', arguments: [{ value: () => 21 }] };
      return action;
    },
  }, { providedCodeActionKinds: [CodeActionKind.QuickFix, CodeActionKind.Refactor] });
  assert.deepEqual(service.snapshot().providers[0].actionKinds, ['quickfix', 'refactor']);
  const { ticket, value } = await request('quickfix');
  assert.deepEqual(seen, [[1, 'quickfix', ['fix'], 1]]);
  assert.deepEqual(value.map(v => v.title), ['Repair']);
  assert.deepEqual(calls, []);
  assert.equal(await service.invoke(8, ticket), false);
  assert.equal(await service.invoke(7, { ...ticket, uri: other }), false);
  assert.equal(await service.invoke(7, { ...ticket, key: 999 }), false);
  assert.equal(await service.invoke(7, ticket), true);
  assert.equal(calls[0][0], 'a');
  assert.equal(calls[0][1].files[0].version, 1);
  assert.equal(calls[0][1].files[0].edits[0].newText, 'ok');
  assert.deepEqual(calls[1], ['a', 'after', 21, 'a']);
});

for (const reason of ['source', 'secondary', 'dispose', 'restart', 'close', 'disabled']) {
  test('a stale or disabled action cannot apply edits after ' + reason, async t => {
    const { api, calls, documents, service, request } = bridge(t);
    const sub = api.registerCodeActionsProvider('*', {
      provideCodeActions() {
        const action = new CodeAction('Rewrite');
        if (reason === 'disabled') action.disabled = { reason: 'Read only' };
        action.edit = new WorkspaceEdit();
        action.edit.replace(other, range, 'other');
        return [action];
      },
    });
    const { ticket } = await request();
    if (reason === 'source') documents.change(uri, { version: 2, content: 'later' });
    if (reason === 'secondary') documents.change(other, { version: 2, content: 'later' });
    if (reason === 'restart') service.begin(['a']);
    if (reason === 'dispose') sub.dispose();
    if (reason === 'close') service.close(7);
    assert.equal(await service.invoke(7, ticket), false);
    assert.deepEqual(calls, []);
  });
}

test('an in-flight resolution receives cancellation on change and rejects a duplicate click', async t => {
  const { api, calls, documents, service, request } = bridge(t);
  let token;
  let finish;
  api.registerCodeActionsProvider('*', {
    provideCodeActions() { return [new CodeAction('Resolve me')]; },
    async resolveCodeAction(action, cancellation) {
      token = cancellation;
      await new Promise(resolve => { finish = resolve; });
      action.command = { command: 'after', arguments: [{ value: () => 1 }] };
      return action;
    },
  });
  const { ticket } = await request();
  const pending = service.invoke(7, ticket);
  assert.equal(await service.invoke(7, ticket), false);
  documents.change(uri, { version: 2, content: 'edited' });
  assert.ok(token.isCancellationRequested);
  finish();
  assert.equal(await pending, false);
  assert.deepEqual(calls, []);
});

test('code lenses resolve inside the host and refreshing a lens revokes its handles', async t => {
  const { api, service, request, calls, providers } = bridge(t);
  const refresh = new EventEmitter();
  const sub = api.registerCodeLensProvider('*', {
    onDidChangeCodeLenses: refresh.event,
    provideCodeLenses() { return [new CodeLens(range)]; },
    resolveCodeLens(lens) {
      lens.command = { command: 'check', title: 'Check', arguments: [{ value: () => 42 }] };
      return lens;
    },
  });
  const first = await request();
  assert.equal(first.value[0].title, 'Check');
  assert.equal('command' in first.value[0], false);
  assert.equal(await providers.actions.invoke('b', first.ticket.handle, 1), false);
  assert.equal(await service.invoke(7, first.ticket), true);
  assert.deepEqual(calls, [['a', 'check', 42, 'a']]);
  refresh.fire();
  assert.equal(await service.invoke(7, first.ticket), false);
  assert.notEqual((await request()).ticket.key, first.ticket.key);
  sub.dispose();
  refresh.fire();
  assert.deepEqual(service.snapshot().providers, []);
});
