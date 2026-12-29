'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { HostTesting } = require('../../dist-electron/extension-host/testing.js');
const { TestService } = require('../../dist-electron/extensions/application/test-service.js');
const { TestMessage, TestTag, TestRunRequest } = require('../../dist-electron/extension-host/vscode-api/test-types.js');
const { Uri, Range } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { Location } = require('../../dist-electron/extension-host/vscode-api/diagnostics.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { readTestView, testLimits } = require('../../dist-electron/extensions/domain/testing.js');
const owner = 'test.cases', root = process.cwd();
function setup(t, trusted = true) {
  const state = { trusted, access: async path => path };
  const packets = [];
  let next;
  const service = new TestService({
    trusted: () => state.trusted, workspace: () => root, file: async () => true,
    authorise: async (id, path) => { assert.equal(id, owner); return state.access(path); },
    changed() { next?.(); },
    send: async (id, data) => host.accept(id, data),
  });
  const host = new HostTesting({
    send: async (id, name, packet) => {
      assert.equal(name, 'tests');
      packets.push(packet);
      return service.update(id, packet);
    },
    warn: () => assert.fail('Unexpected data'),
  }, trusted);
  service.begin([owner]);
  const api = host.api(owner);
  const c = api.createTestController('tests', 'Ejemplos');
  const view = () => service.snapshot().controllers[0];
  const request = payload => service.request({ controller: view()?.key, ...payload });
  const wait = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No update')), 1500);
    next = () => { clearTimeout(timer); next = undefined; resolve(view()); };
  });
  t.after(() => host.release());
  return { c, api, packets, state, view, request, service, wait, host };
}

test('collections preserve parentage, iteration and ownership across transactional replace', t => {
  const { c, api } = setup(t);
  const root = c.createTestItem('root', 'Suite');
  const a = c.createTestItem('a', 'A'), b = c.createTestItem('b', 'B');
  c.items.add(root);
  root.children.replace([a, b]);
  assert.equal(a.parent, root);
  assert.equal(root.parent, undefined);
  assert.equal(root.children.size, 2);
  assert.deepEqual([...root.children].map(pair => pair[0]), ['a', 'b']);
  assert.throws(() => a.children.add(root));
  assert.throws(() => root.children.replace([b, b]));
  assert.equal(root.children.get('a'), a);
  const another = api.createTestController('other', 'Otro');
  assert.throws(() => another.items.add(a));
  assert.throws(() => api.createTestController('other', 'Duplicado'));
  root.children.delete('a');
  assert.equal(a.parent, undefined);
  c.items.delete('root');
  assert.throws(() => b.children.add(root));
  const list = [];
  root.children.forEach(function (entry, group) { assert.equal(group, root.children); this.push(entry.id); }, list);
  assert.deepEqual(list, ['b']);
});

test('lazy resolution, selected profile, test output, inline diff and validated source', async t => {
  const { c, view, wait, request, state } = setup(t);
  const suite = c.createTestItem('root', 'Suite');
  suite.canResolveChildren = true;
  const first = c.createTestItem('first', 'Correcto');
  const item = c.createTestItem('last', 'Último');
  const tag = new TestTag('focused');
  item.tags = [tag];
  c.resolveHandler = parent => parent ? parent.children.replace([first, item]) : c.items.add(suite);
  const profile = c.createRunProfile('Grupo', 1, (query, token) => {
    assert.equal(currentExtension(), owner);
    assert.equal(token.isCancellationRequested, false);
    assert.deepEqual(query.include, [item]);
    assert.equal(query.profile, profile);
    const run = c.createTestRun(query);
    run.enqueued(item);
    run.started(item);
    const failure = TestMessage.diff('Incorrecto', '1', '2');
    failure.location = new Location(Uri.file(path.join(root, 'demo.js')), new Range(1, 4, 1, 5));
    run.failed(item, failure, 35);
    run.appendOutput('detalle\r\n');
    run.end();
    run.passed(item);
  }, true, tag);
  assert.equal((await wait()).resolved, false);
  assert.ok(await request({ action: 'refresh' }));
  const [top] = (await wait()).items;
  assert.equal(top.expandable, true);
  assert.ok(await request({ action: 'resolve', item: top.key }));
  const { items, profiles } = await wait();
  const target = items.find(row => row.label === 'Último');
  assert.equal(target.parent, top.key);
  const command = { action: 'run', item: target.key, profile: profiles[0].key };
  assert.equal(await request({ ...command, item: top.key }), false);
  assert.ok(await request(command));
  const results = await wait();
  const failed = results.items.find(row => row.state === 'failed');
  assert.deepEqual(failed.messages, [{ text: 'Incorrecto', expected: '1', actual: '2' }]);
  assert.equal(failed.duration, 35);
  assert.equal(results.output, 'detalle\r\n');
  assert.ok(!JSON.stringify(view()).includes('demo.js'));
  const open = { action: 'open', item: target.key };
  assert.deepEqual(await request(open),
    { path: path.join(root, 'demo.js'), startLine: 1, startCharacter: 4, endLine: 1, endCharacter: 5 });
  state.access = async file => file === root ? root : path.resolve(root, '..', 'outside.js');
  assert.equal(await request(open), false);
  assert.ok(await request({ action: 'clear' }));
  assert.ok((await wait()).items.every(row => row.state === 'idle'));
  assert.equal(view().output, '');
});

test('cancelling a profile stops its token and active runs and rejects a late run', async t => {
  const { c, wait, view, request } = setup(t);
  let cancelled = 0, old;
  const item = c.createTestItem('case', 'En marcha');
  c.items.add(item);
  c.createRunProfile('Larga', 1, async (query, token) => {
    old = query;
    const run = c.createTestRun(query);
    run.started(item);
    run.token.onCancellationRequested(() => cancelled++);
    await new Promise(resolve => token.onCancellationRequested(() => { cancelled++; resolve(); }));
    run.passed(item);
  });
  const first = await wait();
  assert.ok(await request({ action: 'run', profile: first.profiles[0].key }));
  assert.equal((await wait()).running, true);
  assert.equal(await request({ action: 'clear' }), false);
  assert.equal(await request({ action: 'cancel' }), true);
  assert.equal((await wait()).running, false);
  assert.equal(view().items[0].state, 'cancelled');
  assert.equal(cancelled, 2);
  assert.throws(() => c.createTestRun(old), /cancelado/);
});

test('refresh, profile disposal, updates, reset and cross-owner input are scoped', async t => {
  const { c, view, wait, request, packets, service, host } = setup(t);
  const item = c.createTestItem('id', 'Uno');
  c.items.add(item);
  const profile = c.createRunProfile('Perfil', 1, () => {});
  c.refreshHandler = () => { item.label = 'Dos'; };
  const first = await wait();
  assert.ok(await request({ action: 'refresh' }));
  assert.equal((await wait()).items[0].label, 'Dos');
  assert.equal(service.update(owner, packets[0]), false);
  assert.equal(service.update('other', packets[0]), false);
  assert.equal(host.accept('other', { controller: packets[0].handle, action: 'refresh' }), false);
  profile.dispose();
  assert.deepEqual((await wait()).profiles, []);
  assert.equal(await request({ action: 'run', profile: first.profiles[0].key }), false);
  service.begin([owner]);
  item.busy = true;
  await wait();
  assert.notEqual(view().key, first.key);
  assert.equal(await service.request({ action: 'clear', controller: first.key }), false);
  c.dispose();
  assert.equal(view(), undefined);
  assert.throws(() => c.createTestRun(new TestRunRequest()), /cerrado/);
});

test('restricted tests cannot execute through either endpoint', async t => {
  const { c, service } = setup(t, false);
  assert.throws(() => c.createTestRun(new TestRunRequest()), /confianza/);
  assert.deepEqual(service.snapshot().controllers, []);
  assert.equal(await service.request({ action: 'run', controller: 1, profile: 1 }), false);
});

test('snapshots bound output and sanitize item parents and duplicate profile ids', async t => {
  const { c, wait } = setup(t);
  const item = c.createTestItem('x', 'Prueba');
  c.items.add(item);
  c.createRunProfile('perfil', 2, () => {});
  const run = c.createTestRun(new TestRunRequest());
  run.appendOutput('X'.repeat(testLimits.output + 56));
  run.errored(item, new TestMessage('Error'));
  run.end();
  const view = await wait();
  assert.equal(view.output.length, testLimits.output);
  assert.equal(view.items[0].state, 'errored');
  assert.equal(readTestView({ ...view, items: [{ ...view.items[0], parent: view.items[0].key }] }), undefined);
  assert.equal(readTestView({ ...view, profiles: [...view.profiles, ...view.profiles] }), undefined);
});

test('continuous profiles keep the request alive across runs and stop on disposal', async t => {
  const { c, view, wait, request } = setup(t);
  let again, cancelled = 0;
  const item = c.createTestItem('one', 'Caso');
  c.items.add(item);
  const profile = c.createRunProfile('Vigilar', 1, (query, token) => {
    assert.equal(query.continuous, true);
    assert.deepEqual(query.include, [item]);
    token.onCancellationRequested(() => { cancelled++; });
    again = success => {
      const run = c.createTestRun(query);
      if (success) run.passed(item);
      else run.failed(item, new TestMessage('Error de ensayo'));
      run.end();
    };
    again(true);
  }, true, undefined, true);
  const state = await wait();
  const profileId = state.profiles[0].key;
  assert.equal(state.profiles[0].continuous, true);
  assert.ok(await request({ action: 'run', continuous: true, profile: profileId, item: state.items[0].key }));
  assert.equal((await wait()).watching, profileId);
  assert.equal(view().items[0].state, 'passed');
  assert.equal(await request({ action: 'run', profile: profileId }), false);
  assert.equal(await request({ action: 'clear' }), false);
  again(false);
  assert.equal((await wait()).items[0].state, 'failed');
  profile.dispose();
  assert.equal((await wait()).running, false);
  assert.equal(view().watching, undefined);
  assert.equal(cancelled, 1);
  assert.throws(() => again(true), /cancelado/);
});

test('continuous requests must be opt-in and obey changes to the capability', async t => {
  const { c, wait, request, host, packets } = setup(t);
  let count = 0;
  const profile = c.createRunProfile('Perfil', 1, () => { count++; });
  const key = (await wait()).profiles[0].key;
  const query = { action: 'run', profile: key, continuous: true };
  assert.equal(await request(query), false);
  assert.equal(await host.accept(owner, { ...query, controller: packets[0].handle }), false);
  assert.equal(count, 0);
  profile.supportsContinuousRun = true;
  await wait();
  assert.equal(await request(query), true);
  assert.equal((await wait()).watching, key);
  profile.supportsContinuousRun = false;
  assert.equal((await wait()).running, false);
  assert.equal(count, 1);
});

const { FileCoverage, TestCoverageCount, StatementCoverage, BranchCoverage, DeclarationCoverage } =
  require('../../dist-electron/extension-host/vscode-api/test-types.js');
const { Position } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const coverageUri = Uri.file(path.join(root, 'prueba.js'));

test('coverage is lazy, preserves provider object identity and rechecks access before returning locations', async t => {
  const { c, state, request, wait } = setup(t);
  const data = [
    new StatementCoverage(true, new Position(0, 1)),
    new StatementCoverage(2, new Range(1, 3, 1, 6), [new BranchCoverage(0, undefined, 'falsa')]),
    new DeclarationCoverage('letra', false, new Position(2, 3)),
  ];
  const file = FileCoverage.fromDetails(coverageUri, data);
  let loaded = 0, run, released = 0;
  const profile = c.createRunProfile('Cobertura', 3, value => {
    run = c.createTestRun(value);
    run.onDidDispose(() => released++);
    run.addCoverage(file);
    run.end();
    run.addCoverage(new FileCoverage(Uri.file(path.join(root, 'tarde.js')), new TestCoverageCount(1, 1)));
  });
  profile.loadDetailedCoverage = (execution, report, token) => {
    assert.equal(execution, run);
    assert.equal(report, file);
    assert.equal(token.isCancellationRequested, false);
    loaded++;
    return data;
  };
  assert.ok(await request({ action: 'run', profile: (await wait()).profiles[0].key }));
  const view = await wait();
  assert.equal(view.coverage.length, 1);
  assert.equal(JSON.stringify(view.coverage).includes(root), false);
  const summary = view.coverage[0];
  assert.deepEqual(summary.statements, { covered: 2, total: 2 });
  assert.deepEqual(summary.branches, { covered: 0, total: 1 });
  assert.deepEqual(summary.declarations, { covered: 0, total: 1 });
  assert.equal(loaded, 0);
  const open = () => request({ action: 'coverage', file: summary.key });
  const target = await open();
  assert.equal(loaded, 1);
  assert.equal(target.path, coverageUri.fsPath);
  assert.equal(target.startLine, 1);
  assert.equal(target.startCharacter, 3);
  assert.deepEqual(target.coverage.points.map(p => p.kind), ['statement', 'statement', 'branch', 'declaration']);
  state.access = async file => file === root ? file : path.resolve(root, '../outside.js');
  assert.equal(await open(), false);
  assert.equal(await request({ action: 'clear' }), true);
  assert.equal(released, 1);
  assert.deepEqual((await wait()).coverage, []);
  assert.equal(await open(), false);
});

test('dropping the controller aborts a stalled coverage request and makes its key unusable', async t => {
  const { c, request, wait, host } = setup(t);
  let token;
  const profile = c.createRunProfile('Detalle', 3, () => {});
  profile.loadDetailedCoverage = (_run, _file, value) => { token = value; return new Promise(() => {}); };
  const run = c.createTestRun(new TestRunRequest(undefined, undefined, profile));
  run.addCoverage(new FileCoverage(coverageUri, new TestCoverageCount(2, 3)));
  run.end();
  const file = (await wait()).coverage[0].key;
  const result = request({ action: 'coverage', file });
  assert.equal(token.isCancellationRequested, false);
  host.release(owner);
  assert.equal(await result, false);
  assert.equal(token.isCancellationRequested, true);
});

test('coverage summaries restrict names, counts, duplicate ids and detail sizes before display', () => {
  const { coverageLimits, coverageFiles, coverageReport } = require('../../dist-electron/extensions/domain/test-coverage.js');
  const value = { label: 'demo.js', key: 1, statements: { covered: 2, total: 2 } };
  const list = coverageFiles([null, { ...value, label: '../outside' }, { ...value, key: 0 },
    { ...value, statements: { covered: 3, total: 2 } }, { ...value, statements: { covered: -1, total: 4 } },
    value, value, { ...value, key: 2, branches: { covered: 0, total: Number.MAX_VALUE } }]);
  assert.equal(list.length, 2);
  assert.equal(list[1].branches, undefined);
  const point = { kind: 'branch', hits: 0, startLine: 1, endLine: 1, startCharacter: 0, endCharacter: 3 };
  assert.deepEqual(coverageReport({ points: [{ ...point, hits: -2 }, { ...point, startLine: 2 }, null] }).points, []);
  const report = coverageReport({ points: Array(coverageLimits.points + 50).fill(point) });
  assert.equal(report.points.length, coverageLimits.points);
  assert.equal(report.truncated, true);
});
