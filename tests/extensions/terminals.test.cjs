'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TerminalSessions } = require('../../dist-electron/terminal/sessions.js');
const { ExtensionTerminals } = require('../../dist-electron/extensions/application/extension-terminals.js');
const { HostTerminals } = require('../../dist-electron/extension-host/terminals.js');
const { EventEmitter, Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { asExtension, currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { TerminalExitReason, readLaunch } = require('../../dist-electron/extensions/domain/terminals.js');
const turn = () => new Promise(resolve => setImmediate(resolve));
const owner = 'test.shell';
const root = process.cwd();

function setup(t) {
  const sessions = new TerminalSessions(), ui = [], events = [], launches = [], writes = [];
  const state = { trusted: true, cwd: root, check: async (_owner, cwd) => cwd };
  const warnings = [];
  const host = new HostTerminals({
    send: (who, method, action) => { assert.equal(method, 'terminal'); return service.handle(who, action); },
    warn: (who, message) => warnings.push([who, message]),
  }, true);
  const client = { id: 1, isDestroyed: () => false, send(channel, message) {
    ui.push([channel, message]);
    if (channel === 'terminal:session' && message.kind === 'add') sessions.ready(client, message.id);
  } };
  const child = { pid: 12, write: data => writes.push(data), onExit(cb) { this.exit = cb; },
    onData(cb) { this.data = cb; }, resize() {}, kill() { this.killed = true; } };
  const service = new ExtensionTerminals({
    hub: sessions, trusted: () => state.trusted, workspace: () => state.cwd,
    start: options => { launches.push(options); return child; },
    authorise: (...args) => state.check(...args), client: () => client,
    send: async (who, event) => { events.push(event); return host.accept(who, event); },
  });
  service.begin([owner, 'test.other']);
  const api = host.api(owner);
  t.after(() => { service.begin([]); host.release(); });
  return { sessions, ui, events, host, client, service, state, child, writes, launches, warnings, api };
}

test('system terminal queues early writes, retains launch details in main and publishes typed events once', async t => {
  const { sessions, api, child, writes, launches, ui, client, host } = setup(t);
  const events = [];
  api.onDidOpenTerminal(item => events.push(['open', item]));
  api.onDidCloseTerminal(item => events.push(['exit', item.exitStatus]));
  api.onDidChangeTerminalState(item => events.push(['input', item.state.isInteractedWith]));
  const terminal = api.createTerminal({ name: 'Run', cwd: Uri.file(root), env: { TEST: 'internal', IGNORE: null },
    shellPath: 'tool', shellArgs: ['--path', 'a b'], message: 'Preparado' });
  terminal.show(true);
  terminal.sendText('uno\ndos');
  terminal.sendText('parcial', false);
  assert.equal(await terminal.processId, 12);
  await turn();
  assert.equal(api.terminals[0], terminal);
  assert.deepEqual(host.api('test.other').terminals, []);
  assert.deepEqual(writes, ['uno\rdos\r', 'parcial']);
  assert.equal(launches[0].env.TEST, 'internal');
  assert.deepEqual(launches[0].args, ['--path', 'a b']);
  assert.doesNotMatch(JSON.stringify(ui), /internal|--path/);
  assert.equal(ui[1][1], 'Preparado\r\n');
  assert.equal(ui[2][1].preserveFocus, true);
  const id = ui[0][1].id;
  sessions.activate(client, id);
  assert.equal(api.activeTerminal, terminal);
  sessions.write(client, id, 'test');
  sessions.write(client, id, 'again');
  child.exit({ exitCode: 7 });
  terminal.dispose();
  assert.deepEqual(events, [['open', terminal], ['input', true], ['exit', { code: 7, reason: TerminalExitReason.Process }]]);
  assert.equal(api.activeTerminal, undefined);
  assert.equal(api.terminals.length, 0);
});

test('pseudoterminal input and dimensions stay with the owner, and close disposes event listeners', async t => {
  const { api, sessions, client, launches, ui, service } = setup(t);
  const data = new EventEmitter(), close = new EventEmitter(), name = new EventEmitter();
  const seen = [];
  const terminal = asExtension(owner, () => api.createTerminal({ name: 'Tool', pty: {
    onDidWrite: data.event, onDidClose: close.event, onDidChangeName: name.event,
    open: size => { seen.push([currentExtension(), size.rows]); data.fire('inicio'); },
    close: () => seen.push('closed'),
    handleInput: input => seen.push([currentExtension(), input]),
    setDimensions: size => seen.push([size.columns, size.rows]),
  } }));
  assert.equal(await terminal.processId, undefined);
  name.fire('Updated');
  assert.equal(terminal.name, 'Updated');
  const id = ui[0][1].id;
  assert.equal(await service.handle('test.other', { handle: 1, action: 'send', text: 'wrong' }), false);
  sessions.write(client, id, 'text');
  sessions.resize(client, id, 110, 42);
  close.fire(5);
  const count = ui.length;
  data.fire('late');
  close.fire(3);
  assert.equal(ui.length, count);
  assert.deepEqual(seen, [[owner, 24], [owner, 'text'], [110, 42], 'closed']);
  assert.equal(terminal.exitStatus.code, 5);
  assert.equal(launches.length, 0);
  service.begin([]);
  assert.equal(ui.at(-1)[1].kind, 'reset');
});

test('trust is required in both processes, including during the asynchronous filesystem check', async t => {
  const { api, state, launches, service, sessions } = setup(t);
  const restricted = new HostTerminals({}, false);
  assert.throws(() => restricted.api(owner).createTerminal('blocked'), /confianza/);
  const create = { action: 'create', handle: 7, options: { name: 'test', virtual: false } };
  state.trusted = false;
  assert.equal(await service.handle(owner, create), false);
  state.trusted = true;
  state.check = async () => { state.trusted = false; return root; };
  assert.equal(await service.handle(owner, create), null);
  state.trusted = true;
  state.check = async () => { service.begin([owner]); return root; };
  assert.equal(await service.handle(owner, create), null);
  state.check = async () => { throw new Error('refused'); };
  const failed = api.createTerminal({ cwd: '/other' });
  assert.equal(await failed.processId, undefined);
  assert.equal(failed.exitStatus.reason, TerminalExitReason.Unknown);
  state.cwd = 'ssh://sample/project';
  assert.equal(await service.handle(owner, create), null);
  assert.equal(launches.length, 0);
  assert.equal(sessions.size, 0);
});

test('user close, extension dispose, cancellation before launch and host reset stop each process exactly once', async t => {
  for (const kind of ['user', 'extension', 'pending', 'reset']) {
    const { api, service, sessions, ui, client, child, launches } = setup(t);
    const terminal = api.createTerminal('cmd', 'tool', ['a']);
    if (kind === 'pending') terminal.dispose();
    await terminal.processId;
    if (kind === 'reset') service.begin([]);
    if (kind === 'extension') terminal.dispose();
    if (kind === 'user') sessions.close(ui[0][1].id, 'user', client);
    await turn();
    assert.equal(sessions.size, 0);
    if (kind === 'pending') assert.equal(launches.length, 0);
    else assert.equal(child.killed, true);
    if (kind !== 'reset') assert.equal(terminal.exitStatus.reason,
      kind === 'user' ? TerminalExitReason.User : TerminalExitReason.Extension);
  }
});

test('malformed PTY launch data is rejected and a virtual terminal never forwards shell settings', () => {
  const base = { name: 'Test', virtual: false };
  for (const extra of [{ shellArgs: ['\0'] }, { cwd: '' }, { env: { 'a=b': 'x' } },
    { env: { a: 4 } }, { message: 'x'.repeat(33000) }, { shellArgs: ['x'.repeat(24000)].flatMap(s => Array(8).fill(s)) }])
    assert.equal(readLaunch({ ...base, ...extra }), null);
  const virtual = readLaunch({ ...base, virtual: true, env: { A: 'value' }, shellPath: 'tool' });
  assert.equal(virtual.env, undefined);
  assert.equal(virtual.shellPath, undefined);
});

test('los cambios de entorno son locales, acotados y se retiran al desactivar la extensión', () => {
  const { TerminalVariables } = require('../../dist-electron/extension-host/vscode-api/terminal-environment.js');
  const { TerminalEnvironment } = require('../../dist-electron/extensions/application/terminal-environment.js');
  let trusted = true;
  const env = new TerminalEnvironment(() => trusted);
  env.begin([owner, 'other']);
  const a = new TerminalVariables(entries => assert.ok(env.update(owner, entries)), root);
  const b = new TerminalVariables(entries => assert.ok(env.update('other', entries)), root);
  const applied = () => {
    const copy = { VAR: 'base' };
    env.apply(copy);
    return copy;
  };
  assert.equal(a.getScoped({ workspaceFolder: { uri: Uri.file(root) } }), a);
  assert.throws(() => a.getScoped({ workspaceFolder: { uri: Uri.file(root + '/other') } }));
  a.prepend('VAR', 'a');
  b.append('VAR', 'b');
  b.replace('EXTRA', 'value');
  b.append('SHELL_ONLY', 'unused', { applyAtProcessCreation: false });
  assert.deepEqual(applied(), { VAR: 'abaseb', EXTRA: 'value' });
  assert.deepEqual([...a].map(([key]) => key), ['VAR']);
  for (const invalid of ['__proto__', 'LD_PRELOAD', 'ELECTRON_RUN_AS_NODE', 'X=Y'])
    assert.throws(() => a.replace(invalid, 'invalid'));
  assert.throws(() => a.append('LARGE', 'x'.repeat(33000)));
  assert.equal(env.update('unknown', []), false);
  assert.equal(env.update(owner, [['A', { type: 3, value: 'unsafe' }]]), false);
  trusted = false;
  assert.deepEqual(applied(), { VAR: 'base' });
  trusted = true;
  a.dispose();
  assert.throws(() => a.replace('VAR', 'retired'));
  assert.equal(applied().VAR, 'baseb');
  b.delete('VAR');
  assert.equal(applied().VAR, 'base');
  env.begin([]);
  assert.deepEqual(applied(), { VAR: 'base' });
});
