const assert = require('node:assert/strict');
const test = require('node:test');
const { HostDiagnostics, Diagnostic } = require('../../dist-electron/extension-host/vscode-api/diagnostics.js');
const { Range, Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { DiagnosticService } = require('../../dist-electron/extensions/application/diagnostic-service.js');
const { mergeProblems, extensionProblems, DiagnosticMarkers } = require('../../src/extensions/diagnosticMarkers.ts');
const uri = Uri.file('/w/a.ts');
const diagnostic = new Diagnostic(new Range(2, 5, 2, 10), 'Review', 1);
const data = { uri: uri.fsPath, version: 2, items: [{
  startLine: 2, startCharacter: 5, endLine: 2, endCharacter: 10, severity: 1,
  message: 'Review', source: 'checks', tags: [1, 999], secret: 'discard',
}] };
const group = { ...data, owner: 'a.test' };

test('collections are iterable and independently owned, with one notification for a batch', async () => {
  let version = 1;
  const sent = [], events = [];
  const host = new HostDiagnostics(() => version, (owner, update) => sent.push({ owner, ...update }));
  const a = host.api('a.test'), b = host.api('b.test');
  const x = a.createDiagnosticCollection('check'), y = b.createDiagnosticCollection('check');
  b.onDidChangeDiagnostics(event => events.push(event.uris));
  assert.deepEqual([...x.get(uri)], []);
  assert.equal(x.has(uri), false);
  x.set([[uri, [diagnostic]], [uri, [diagnostic]]]);
  y.set(uri, [diagnostic]);
  assert.equal(x.get(uri).length, 2);
  assert.equal(Array.from(x).length, 1);
  assert.equal(a.getDiagnostics(uri).length, 3);
  assert.equal(b.getDiagnostics().length, 1);
  await Promise.resolve();
  assert.equal(events.length, 1);
  assert.equal(events[0].length, 1);
  assert.deepEqual(sent.map(row => row.items.length), [2, 1]);
  host.release('a.test');
  assert.equal(a.getDiagnostics(uri).length, 1);
  await Promise.resolve();
  assert.equal(sent.at(-1).owner, 'a.test');
  assert.deepEqual(sent.at(-1).items, []);
  version++;
  assert.deepEqual(a.getDiagnostics(uri), []);
  y.clear();
  assert.equal(y.has(uri), false);
  host.dispose();
});

function service(authorise = async () => {}) {
  const broker = new DiagnosticService({ version: () => 2, changed() {}, authorise });
  broker.begin(['a.test', 'b.test']);
  return broker;
}

test('source messages, ranges and tags are bounded, invalid diagnostics and extraneous data are dropped', async () => {
  const broker = service();
  await broker.publish('a.test', { ...data, items: [...data.items, { ...data.items[0], endLine: -1 }] });
  const [{ items }] = broker.snapshot().groups;
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].tags, [1]);
  assert.equal(items[0].secret, undefined);
  assert.equal(await broker.publish('a.test', { ...data, version: 1, items: [] }), false);
  await assert.rejects(broker.publish('no.such', data), { code: 'INVALID_PAYLOAD' });
  await assert.rejects(broker.publish('a.test', { ...data, items: new Array(1001) }));
  broker.invalidate(data.uri);
  assert.deepEqual(broker.snapshot().groups, []);
});

test('new publications, edits and restarts supersede a slow authorization', async () => {
  for (const reason of ['clear', 'edit', 'restart', 'release']) {
    let release;
    const broker = service(() => new Promise(resolve => { release = resolve; }));
    const slow = broker.publish('a.test', data);
    if (reason === 'edit') broker.invalidate(data.uri);
    if (reason === 'clear') await broker.publish('a.test', { ...data, items: [] });
    if (reason === 'release') broker.release('a.test');
    if (reason === 'restart') broker.begin(['a.test']);
    release();
    assert.equal(await slow, false);
    assert.deepEqual(broker.snapshot().groups, []);
  }
});

test('la salida de un proveedor conserva los diagnósticos de sus vecinos', async () => {
  const broker = service();
  await broker.publish('a.test', data);
  await broker.publish('b.test', data);
  broker.release('a.test');
  assert.deepEqual(broker.snapshot().groups.map(item => item.owner), ['b.test']);
  await assert.rejects(broker.publish('a.test', data), { code: 'INVALID_PAYLOAD' });
  assert.equal(await broker.publish('b.test', data), true);
});

test('problems retain native LSP and extension sources independently', () => {
  const [warning] = extensionProblems([group]);
  assert.equal(warning.startLine, 3);
  assert.equal(warning.startColumn, 6);
  assert.equal(warning.severity, 2);
  const lsp = { ...warning, extensionId: undefined, source: 'ts', startLine: 1 };
  const both = mergeProblems([warning], [lsp], 'lsp', data.uri);
  assert.deepEqual(both, [lsp, warning]);
  assert.deepEqual(mergeProblems(both, [], 'lsp'), [warning]);
  assert.deepEqual(mergeProblems(both, [], 'extensions'), [lsp]);
});

test('a late snapshot cannot resurrect markers cleared by a newer event', async () => {
  const changed = [];
  let send, publish;
  const layer = new DiagnosticMarkers();
  const model = { isDisposed: () => false, uri: { toString: () => data.uri } };
  const mono = {
    MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
    Uri: { parse: str => str, file: str => str },
    editor: {
      onDidCreateModel: fn => { publish = fn; return { dispose() {} }; }, getModels: () => [model],
      setModelMarkers: (_model, owner, markers) => changed.push([owner, markers.length]),
    },
  };
  const dispose = layer.watch({
    snapshot: async () => ({ revision: 1, groups: [group] }),
    onChange: fn => { send = fn; return { dispose() {} }; },
  }, () => {});
  send({ revision: 2, groups: [group] });
  layer.attach(mono);
  assert.ok(publish);
  send({ revision: 3, groups: [] });
  await Promise.resolve();
  assert.deepEqual(changed, [['forge.extensions', 1], ['forge.extensions', 0]]);
  dispose();
});
