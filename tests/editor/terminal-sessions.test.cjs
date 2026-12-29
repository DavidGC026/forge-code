'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TerminalSessions } = require('../../dist-electron/terminal/sessions.js');
const { startProcess, terminalEnvironment } = require('../../dist-electron/terminal/process.js');
const { terminalSessionManager } = require('../../src/services/terminalSessionManager.ts');

function client(id) {
  return { id, events: [], isDestroyed: () => false, send(...args) { this.events.push(args); } };
}
function processMock() {
  const actions = [];
  return {
    actions, onData(fn) { this.data = fn; }, onExit(fn) { this.exit = fn; },
    kill() { actions.push('kill'); this.exit({ exitCode: 15 }); },
    write(s) { actions.push(s); }, resize(x, y) { actions.push([x, y]); },
  };
}

test('terminal output, control, resize and shutdown stay with the window that launched each PTY', () => {
  const hub = new TerminalSessions();
  const a = client(1), b = client(2), first = processMock(), second = processMock();
  const focus = [], closed = [];
  const id = hub.add(a, first, { active: value => focus.push(value), exit: (code, cause) => closed.push([code, cause]) });
  const other = hub.add(b, second);
  hub.ready(b, id);
  assert.equal(hub.write(b, id, 'discard'), false);
  hub.resize(b, id, 10, 10);
  hub.resize(a, id, -1, 0);
  hub.close(id, 'user', b);
  assert.deepEqual(first.actions, []);
  hub.ready(a, id);
  hub.ready(b, other);
  first.data('first');
  second.data('second');
  hub.activate(b, id);
  hub.activate(a, id);
  hub.activate(a, id);
  hub.write(a, id, 'ok');
  hub.resize(a, id, 100, 28);
  hub.closeAll(a);
  assert.deepEqual(first.actions, ['ok', [100, 28], 'kill']);
  assert.deepEqual(focus, [true, false]);
  assert.deepEqual(closed, [[undefined, 'shutdown']]);
  assert.equal(a.events[0][1], 'first');
  assert.deepEqual(b.events, [['terminal:data:' + other, 'second']]);
  assert.equal(hub.size, 1);
  hub.closeAll();
  assert.equal(hub.size, 0);
});

test('a process can exit before a terminal subscribes, and the bounded prelude arrives once before exit', () => {
  const hub = new TerminalSessions(), app = client(1), child = processMock();
  const id = hub.add(app, child);
  child.data('x'.repeat(1_200_000));
  child.data('done');
  child.exit({ exitCode: 9 });
  assert.equal(hub.write(app, id, 'late'), false);
  assert.equal(app.events.length, 0);
  hub.ready(app, id);
  hub.ready(app, id);
  assert.equal(app.events[0][1].length, 1024 * 1024);
  assert.ok(app.events[0][1].endsWith('done'));
  assert.deepEqual(app.events[1], ['terminal:exit:' + id, 9]);
  assert.equal(app.events.length, 2);
  assert.equal(hub.size, 0);
});

test('fallback processes preserve UTF-8, final output and codes even on launch failure', async () => {
  assert.deepEqual(terminalEnvironment({ strictEnv: true, env: { A: '1', B: undefined, C: null } }), { A: '1' });
  assert.equal(terminalEnvironment({ env: { PATH: null } }).PATH, undefined);
  for (const fail of [false, true]) {
    const child = startProcess({
      executable: fail ? 'forge-fixture-nonexistent-binary' : process.execPath,
      args: ['-e', 'process.stdout.write("acción"); process.exitCode=7;'],
    }, false);
    let output = '';
    child.onData(text => { output += text; });
    const { exitCode } = await new Promise(resolve => child.onExit(resolve));
    assert.equal(exitCode, fail ? 127 : 7);
    assert.match(output, fail ? /iniciar el proceso/ : /acción/);
  }
});

test('renderer attaches before flushing output and replays an ended terminal without spawning a second shell', async t => {
  const before = global.window;
  const api = {
    terminalCreate: assert.fail,
    terminalOnData: (id, feed) => { api.data = feed; return { dispose() {} }; },
    terminalOnExit: (id, end) => { api.exit = end; return { dispose() {} }; },
    terminalReady() { api.data('uno'); api.data('dos'); api.exit(7); },
    terminalKill: assert.fail,
  };
  global.window = { electronAPI: api };
  t.after(() => { global.window = before; });
  const id = 'owned';
  await terminalSessionManager.start(id, {}, 'term-1');
  assert.equal(await terminalSessionManager.start(id, {}), 'term-1');
  const data = [];
  terminalSessionManager.subscribeToData(id, text => data.push(text));
  terminalSessionManager.subscribeToExit(id, code => data.push(code));
  assert.deepEqual(data, ['unodos', 7]);
  assert.equal(terminalSessionManager.destroy(id), true);
});
