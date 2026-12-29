'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RoutedExtensionHost } = require('../../dist-electron/extensions/infrastructure/hosts/routed-host.js');
const { createFakeLauncher, createFakeTimers, eventEnvelope, responseTo, flush } = require('./helpers/rpc-harness.cjs');

function setup(t, observeRequest) {
  const timers = createFakeTimers();
  const events = [], calls = [];
  const build = target => createFakeLauncher(timers, {
    respond(envelope) {
      if (envelope.method === 'documents.willSave') return responseTo(envelope,
        [{ owner: 'test.' + target, edits: [] }, ...(target === 'web' ? [{ owner: 'test.node', edits: [] }] : [])]);
      if (['lifecycle.activate', 'commands.execute'].includes(envelope.method)) return responseTo(envelope, target);
      if (envelope.kind !== 'request') return null;
    },
  });
  const launchers = { node: build('node'), web: build('web'), ssh: build('ssh') };
  const extensions = Object.keys(launchers).map(target => ({
    id: 'test.' + target, target, version: '1', dir: '/store/' + target, main: './index.js',
    globalStoragePath: '/global/' + target, workspaceStoragePath: null, extensionMode: 'test',
  }));
  let revision = 1;
  const snapshot = () => ({
    apiVersion: '1.85.0', workspace: '/w', trust: true, configuration: { revision: revision++ }, documents: [],
    editors: { editors: [], activeUri: null },
  });
  const host = new RoutedExtensionHost({
    launcher: launchers.node, timers, initialize: () => ({ ...snapshot(), extensions }),
    snapshot, observeRequest, onRequest: async request => calls.push(request),
    separate: descriptor => ({ launcher: launchers[descriptor.target], initialize: value => value }),
  });
  host.onEvent(event => events.push(event));
  const send = (target, method = 'lifecycle.activate') => host.request(method, {}, { extensionId: 'test.' + target });
  t.after(async () => { await host.stop(); assert.equal(timers.pendingTimers(), 0); });
  return { host, send, launchers, events, calls };
}

test('cada host recibe solo su descriptor y se inicia una vez al activarse', async t => {
  const { host, send, launchers } = setup(t);
  await host.start();
  assert.equal(launchers.web.generations.length, 0);
  await assert.rejects(send('web', 'commands.execute'), /sesión/);
  assert.deepEqual(await Promise.all([send('web'), send('web')]), ['web', 'web']);
  assert.equal(launchers.web.generations.length, 1);
  assert.equal(await send('ssh'), 'ssh');
  for (const [kind, launcher] of Object.entries(launchers)) {
    const initial = launcher.latest().sent[0].payload;
    assert.deepEqual(initial.extensions.map(item => item.id), ['test.' + kind]);
    assert.equal(await send(kind, 'commands.execute'), kind);
    if (kind !== 'node') assert.ok(initial.configuration.revision > 1);
  }
  await host.request('documents.sync', { kind: 'open', document: { uri: '/w/a', content: 'hola' } });
  for (const launcher of Object.values(launchers)) assert.equal(launcher.latest().sent.at(-1).method, 'documents.sync');
  const worker = launchers.web.latest();
  await host.restart();
  assert.equal(worker.killed, true);
  assert.equal(launchers.ssh.latest().killed, true);
  assert.equal(host.state.generation, 2);
  await send('web');
  assert.equal(launchers.web.generations.length, 2);
});

test('rechaza llamadas con otra identidad y retira comandos del proceso que finaliza', async t => {
  const { host, send, launchers, events, calls } = setup(t);
  await host.start();
  await send('web');
  const child = launchers.web.latest();
  for (const extensionId of ['test.node', 'test.web']) {
    child.deliver(eventEnvelope('commands.register', { command: 'say.' + extensionId, extensionId }, { extensionId }));
    child.deliver({ v: 1, kind: 'request', gen: 1, id: 55, method: 'workspace.fs.stat', extensionId, payload: {} });
    await flush();
  }
  assert.deepEqual(calls.map(item => item.extensionId), ['test.web']);
  child.exit(1);
  const commands = events.filter(event => event.type === 'notification');
  assert.deepEqual(commands.map(event => event.envelope.method), ['commands.register', 'commands.unregister']);
  assert.ok(commands.every(event => event.envelope.payload.command === 'say.test.web'));
  assert.equal(events.at(-1).type, 'separate-error');
  assert.equal(host.state.status, 'running');
  assert.equal(await send('node', 'commands.execute'), 'node');
  await assert.rejects(send('web', 'commands.execute'));
});

test('antes de guardar pregunta solo a procesos activos y mantiene la identidad de cada Worker', async t => {
  const { host, send, launchers } = setup(t);
  await host.start();
  await send('web');
  const changes = await host.request('documents.willSave', { uri: '/w/a', reason: 1, version: 5 });
  assert.deepEqual(changes.map(c => c.owner), ['test.node', 'test.web']);
  assert.equal(launchers.ssh.generations.length, 0);
});

test('el diagnóstico registra solo el propietario y la categoría de operaciones de los tres entornos', async t => {
  const results = [];
  const { host, send } = setup(t, r => {
    results.push(r);
    if (r.id === 'test.web') throw Error('diagnosis unavailable');
  });
  await host.start();
  await assert.rejects(send('ssh', 'commands.execute'));
  for (const id of ['node', 'web', 'ssh']) {
    await send(id);
    assert.equal(await host.request('commands.execute', { command: 'PRIVATE' }, { extensionId: 'test.' + id }), id);
  }
  assert.deepEqual(results, ['node', 'web', 'ssh'].map(id =>
    ({ id: 'test.' + id, area: 'commands', generation: 1, completed: true })));
});
