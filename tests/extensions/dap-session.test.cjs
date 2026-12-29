'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { adapter } = require('../fixtures/extensions/host/debug/adapter.cjs');
const { DapSession } = require('../../dist-electron/extension-host/debug/session.js');
const { DapConnection } = require('../../dist-electron/extension-host/debug/connection.js');
const { DapReader, frame } = require('../../dist-electron/extension-host/debug/framing.js');
const { EventEmitter, Uri, Range } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { Location } = require('../../dist-electron/extension-host/vscode-api/diagnostics.js');
const { DebugAdapterExecutable, DebugAdapterInlineImplementation, DebugAdapterServer, SourceBreakpoint, FunctionBreakpoint } =
  require('../../dist-electron/extension-host/vscode-api/debug-types.js');

const file = path.resolve('tareas.txt');
function inline(handle = adapter) {
  const emitter = new EventEmitter();
  return new DebugAdapterInlineImplementation({
    onDidSendMessage: emitter.event,
    handleMessage: handle(packet => emitter.fire(packet)),
    dispose() { emitter.dispose(); },
  });
}
async function until(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await delay(10);
  }
  assert.fail('El adaptador no llegó al estado esperado.');
}

test('DAP headers count UTF-8 bytes across fragmented and coalesced reads', () => {
  const result = [];
  const reader = new DapReader(payload => result.push(payload));
  const first = { value: 'línea 🚀' };
  const next = { value: 'otro' };
  for (const byte of frame(first)) reader.push(Buffer.from([byte]));
  reader.push(Buffer.concat([frame(next), frame(first)]));
  assert.deepEqual(result, [first, next, first]);
  for (const header of ['Content-Length: 0', 'Content-Length: 100000000', 'Content-Length: 2\r\nContent-Length: 3', 'Otra: 1'])
    assert.throws(() => new DapReader(() => {}).push(Buffer.from(header + '\r\n\r\n')), /inválido/);
  assert.throws(() => reader.push(Buffer.alloc(8200)), /larga/);
});

function setup(t, descriptor, request = 'launch') {
  const log = [], sent = [], custom = [], output = [], ended = [];
  const points = [{ path: file, line: 2 }];
  const declared = [new SourceBreakpoint(new Location(Uri.file(file), new Range(1, 0, 1, 1))), new FunctionBreakpoint('foo')];
  const session = new DapSession({
    type: 'ensayo', workspace: process.cwd(), descriptor, configuration: { type: 'ensayo', name: 'Ensayo', request, program: file },
    points: () => points, breakpoints: () => declared, changed() {},
    trackers: [{
      onWillStartSession() { log.push('starting'); },
      onWillReceiveMessage(message) { sent.push(message); log.push(message.command); },
      onDidSendMessage(message) { if (message.event) log.push(message.event); },
      onWillStopSession() { log.push('stopping'); }, onExit() { log.push('exit'); },
    }, { onWillReceiveMessage() { throw new Error('Observer'); } }],
    custom: (event, body) => custom.push([event, body]), output: text => output.push(text), ended: error => ended.push(error),
  });
  t.after(() => session.dispose());
  return { session, log, sent, custom, output, ended, points, declared };
}

for (const kind of ['inline', 'stdio']) test('DAP ' + kind + ' configures, breaks, inspects, steps and terminates', async t => {
  const descriptor = kind === 'inline' ? inline() :
    new DebugAdapterExecutable(process.execPath, [require.resolve('../fixtures/extensions/host/debug/adapter.cjs')]);
  const { session, log, sent, custom, output, ended, points, declared } = setup(t, descriptor);
  const view = () => session.snapshot();
  const paused = line => until(() => view().phase === 'paused' && view().scopes[0]?.values[0]?.value === String(line));
  assert.equal(await session.start(), true);
  await paused(2);
  assert.deepEqual(log.slice(0, 7), ['starting', 'initialize', 'launch', 'initialized', 'setBreakpoints',
    'setFunctionBreakpoints', 'configurationDone']);
  assert.equal(session.breakpoints.get(declared[0]).verified, true);
  assert.deepEqual(custom, [['fixture.started', { ready: true }]]);
  assert.equal(view().reason, 'breakpoint');
  assert.match(output[0], /café/);
  assert.deepEqual((await session.custom('inspectStops')), { stops: [2] });
  const command = (action, id) => session.control({ action, id });
  assert.equal((await command('location', 10)).startLine, 1);
  assert.equal((await command('variables', 2))[0].value, 'pendiente');
  assert.deepEqual(await command('variables', 99), []);
  assert.ok(await command('thread', 2));
  assert.equal(view().frames[0].name, 'ayuda');
  assert.ok(await command('frame', 11));
  assert.equal(view().scopes[0].values[0].value, 'inicial');
  assert.ok(await command('frame', 10));
  assert.ok(await command('next'));
  await paused(3);
  assert.equal(view().reason, 'step');
  assert.ok(await session.control({ action: 'evaluate', expression: 'línea' }));
  assert.match(output.join(''), /> línea\n3/);
  points.length = 0;
  declared.length = 0;
  await session.sync();
  assert.deepEqual(await session.custom('inspectStops'), { stops: [] });
  assert.ok(await command('continue'));
  assert.equal(view().phase, 'running');
  assert.equal(await command('next'), false);
  assert.ok(await command('pause'));
  await paused(3);
  assert.ok(await command('restart'));
  await paused(1);
  await session.stop();
  assert.equal(ended.length, 1);
  assert.equal(ended[0], undefined);
  assert.equal(sent.at(-1).arguments.terminateDebuggee, true);
  assert.deepEqual(log.slice(-3), ['disconnect', 'stopping', 'exit']);
  assert.ok(log.includes('terminate'));
});

test('disconnecting from an attached program does not ask to terminate it', async t => {
  const { session, sent } = setup(t, inline(), 'attach');
  assert.ok(await session.start());
  await session.stop();
  assert.ok(!sent.some(message => message.command === 'terminate'));
  assert.equal(sent.at(-1).arguments.terminateDebuggee, false);
});

test('requests time out, reject on close and decline reverse requests', async () => {
  const sent = [], ended = [];
  const listener = { event() {}, output() {}, end: error => ended.push(error) };
  const wire = new DapConnection(listener);
  wire.connect(inline(send => message => {
    sent.push(message);
    if (message.command === 'reverse' && message.type === 'request')
      send({ seq: 7, type: 'request', command: 'runInTerminal' });
  }), process.cwd());
  await assert.rejects(wire.request('reverse', {}, 8), /no respondió/);
  assert.equal(sent[1].type, 'response');
  assert.equal(sent[1].success, false);
  const pending = wire.request('unfinished');
  wire.dispose();
  await assert.rejects(pending, /finalizado/);
  assert.deepEqual(ended, [undefined]);
  const server = new DapConnection(listener);
  assert.throws(() => server.connect(new DebugAdapterServer(8200, 'test.invalid'), process.cwd()), /dirección local/);
});
