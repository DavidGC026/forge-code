'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { DebugService } = require('../../dist-electron/extensions/application/debug-service.js');
const { HostDebug } = require('../../dist-electron/extension-host/debug/host.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { effectiveActivationEvents, parseActivationEvent } = require('../../dist-electron/extensions/domain/activation-events.js');
const { readDebuggers } = require('../../dist-electron/extensions/domain/debug.js');
const { debugLimits } = require('../../dist-electron/extensions/domain/debug-session.js');
const { EventEmitter } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { DebugAdapterInlineImplementation } = require('../../dist-electron/extension-host/vscode-api/debug-types.js');
const { adapter } = require('../fixtures/extensions/host/debug/adapter.cjs');
const dir = path.resolve(__dirname, '../fixtures/extensions/host/debug');
const spec = new VscodeManifestReader().read(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const owner = spec.id, type = 'forge-ensayo';

function setup(t, trusted = true, runTask) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-debug-'));
  const program = path.join(root, 'tareas.txt');
  fs.writeFileSync(program, 'uno\ndos\ntres');
  const events = [];
  const state = { trusted, realpath: async file => file };
  const service = new DebugService({
    runTask, trusted: () => state.trusted, changed() {}, workspace: () => root,
    authorise: (_, file) => state.realpath(file), realpath: file => state.realpath(file),
    file: async file => fs.existsSync(file),
    activate: async (id, event) => { events.push(event); assert.equal(id, owner); },
    send: async (id, query) => host.accept(id, query),
  });
  service.begin([spec]);
  const host = new HostDebug({ send: async (id, method, change) => {
    assert.equal(method, 'debug');
    return service.update(id, change);
  }, warn: assert.fail }, trusted ? root : null, { descriptor: () => ({ ...spec, dir }), file: () => program });
  const api = host.api(owner);
  const config = { type, request: 'launch', name: 'Perfil', program: '${file}', stopOnEntry: true };
  api.registerDebugConfigurationProvider(type, {
    provideDebugConfigurations: () => [config],
    resolveDebugConfiguration(_folder, cfg) { events.push('resolve'); return cfg; },
    resolveDebugConfigurationWithSubstitutedVariables(_folder, cfg) {
      events.push('resolved'); assert.equal(cfg.program, program); return cfg;
    },
  });
  api.registerDebugAdapterDescriptorFactory(type, {
    createDebugAdapterDescriptor(session, fallback) {
      if (session.configuration.external) return fallback;
      if (session.configuration.broken) throw new Error('Adaptador de ensayo no disponible');
      const emitter = new EventEmitter();
      return new DebugAdapterInlineImplementation({
        onDidSendMessage: emitter.event, handleMessage: adapter(packet => emitter.fire(packet)), dispose() { emitter.dispose(); },
      });
    },
  });
  api.registerDebugAdapterTrackerFactory('*', { createDebugAdapterTracker() {
    return { onWillReceiveMessage(m) { events.push(m.command); }, onExit() { events.push('exit'); } };
  } });
  api.onDidStartDebugSession(() => events.push('started'));
  api.onDidTerminateDebugSession(() => events.push('end'));
  api.onDidReceiveDebugSessionCustomEvent(event => events.push(event.event));
  const request = (action, data) => service.request({ action, ...data });
  t.after(() => { host.release(); fs.rmSync(root, { recursive: true, force: true }); });
  return { api, service, events, state, program, root, request, config, host };
}

test('debugger manifest preserves local launch metadata and activates only executable extensions', () => {
  const entry = decodeInstalledExtensionRecord(owner, { ...spec, dir });
  assert.deepEqual(entry.debuggers, spec.debuggers);
  assert.ok(effectiveActivationEvents(entry).includes('onDebugResolve:' + type));
  assert.deepEqual(effectiveActivationEvents({ ...entry, main: null }), []);
  for (const event of ['onDebug', 'onDebugInitialConfigurations', 'onDebugDynamicConfigurations',
    'onDebugAdapterProtocolTracker:*', 'onDebugResolve:ensayo']) {
    assert.equal(parseActivationEvent(event).kind, 'debug');
  }
  assert.equal(readDebuggers([{ type, program: 'one', windows: { program: 'two' } }], 'win32')[0].program, 'two');
});

test('JSONC project choices precede provider and extension defaults without revealing the launch payload', async t => {
  const { root, config, service, request, events } = setup(t);
  fs.mkdirSync(path.join(root, '.vscode'));
  fs.writeFileSync(path.join(root, '.vscode', 'launch.json'),
    '{ // available\n "configurations": [' + JSON.stringify({ ...config, name: 'Proyecto', env: { FOO: 'private' } }) + ',],}');
  assert.ok(await request('refresh'));
  assert.equal(events[0], 'onDebugResolve:' + type);
  const view = service.snapshot();
  assert.deepEqual(view.choices.map(row => row.from), ['project', 'provider', 'extension']);
  assert.ok(!JSON.stringify(view).includes('private'));
  await request('refresh');
  assert.equal(await request('launch', { key: view.choices[0].key }), false);
  service.begin([]);
  assert.deepEqual(service.snapshot().choices, []);
});

test('launch, owner-scoped trackers and breakpoints, frame source, variable references and teardown', async t => {
  const { request, api, service, state, program, events } = setup(t);
  await request('refresh');
  assert.ok(await request('toggle', { path: program, line: 2 }));
  assert.ok(await request('launch', { key: service.snapshot().choices[0].key }));
  for (let i = 0; i < 100 && !service.snapshot().session?.scopes.length; i++) await delay(10);
  const { session, points } = service.snapshot();
  assert.equal(session.phase, 'paused');
  assert.equal(session.reason, 'breakpoint');
  assert.equal(api.activeDebugSession.name, 'Perfil');
  assert.equal(points[0].verified, true);
  assert.equal(api.breakpoints[0].location.range.start.line, 1);
  assert.ok(events.includes('resolve') && events.includes('resolved') && events.includes('started') && events.includes('fixture.started'));
  assert.deepEqual(await api.activeDebugSession.customRequest('inspectStops'), { stops: [2] });
  assert.equal(await request('next', { session: -1 }), false);
  const perform = (action, id) => request(action, { session: session.key, id });
  assert.equal((await perform('variables', 2))[0].value, 'pendiente');
  assert.equal((await perform('location', 10)).path, program);
  state.realpath = async file => file === program ? path.resolve('outside.txt') : file;
  assert.equal(await perform('location', 10), false);
  assert.equal(await request('toggle', { path: program, line: 1 }), false);
  assert.equal(service.update('other', { kind: 'end', session: 1, output: 'wrong' }), false);
  assert.ok(await request('removeAll'));
  assert.deepEqual(await api.activeDebugSession.customRequest('inspectStops'), { stops: [] });
  assert.ok(await perform('stop'));
  assert.equal(api.activeDebugSession, undefined);
  assert.deepEqual(events.slice(-2), ['exit', 'end']);
  assert.equal(await perform('continue'), false);
});

test('trust is checked on both endpoints, including direct commands and stale session keys', async t => {
  const restricted = setup(t, false);
  await assert.rejects(restricted.api.startDebugging(undefined, restricted.config), /confianza/);
  assert.equal(await restricted.request('refresh'), false);
  const { api, service, state, config, request } = setup(t);
  state.trusted = false;
  assert.equal(await api.startDebugging(undefined, config), false);
  state.trusted = true;
  assert.ok(await api.startDebugging(undefined, 'Perfil'));
  const key = service.snapshot().session.key;
  service.begin([]);
  assert.equal(await request('stop', { session: key }), false);
  assert.equal(service.snapshot().session, undefined);
  await api.stopDebugging();
});

test('prelaunch tasks and interactive substitutions cannot be silently skipped', async t => {
  const { api, config, service } = setup(t);
  assert.equal(await api.startDebugging(undefined, { ...config, preLaunchTask: 'build' }), false);
  assert.match(service.snapshot().error, /tareas/);
  await assert.rejects(api.startDebugging(undefined, { ...config, postDebugTask: {} }), /tareas/);
  await assert.rejects(api.startDebugging(undefined, { ...config, extra: '${command:example}' }), /interactiva/);
  assert.equal(service.snapshot().session, undefined);
});

const turn = () => new Promise(resolve => setImmediate(resolve));

test('a failed prelaunch task prevents the adapter, a running task can be cancelled and a late success is ignored', async t => {
  const calls = [];
  let complete;
  const { api, config, service, request, events } = setup(t, true, async (name, signal) => {
    calls.push({ name, signal });
    return name === 'fallar' ? false : new Promise(resolve => { complete = resolve; });
  });
  const launch = name => api.startDebugging(undefined, { ...config, preLaunchTask: name, postDebugTask: 'final' });
  assert.equal(await launch('fallar'), false);
  assert.match(service.snapshot().error, /previa «fallar»/);
  assert.ok(!events.includes('initialize'));
  const job = launch('compilar');
  await turn();
  const { session } = service.snapshot();
  assert.deepEqual(session.task, { phase: 'before', name: 'compilar' });
  assert.equal(await request('stop', { session: session.key + 1 }), false);
  assert.equal(await request('stop', { session: session.key }), true);
  assert.equal(await job, false);
  assert.ok(calls[1].signal.aborted);
  complete(true);
  await turn();
  assert.deepEqual(calls.map(call => call.name), ['fallar', 'compilar']);
  assert.equal(service.snapshot().session, undefined);
  assert.ok(!events.includes('initialize'));
});

test('the default build precedes adapter startup and postDebugTask is run once after termination', async t => {
  const calls = [];
  let finish;
  const { api, config, events, service } = setup(t, true, async name => {
    calls.push(name);
    if (name === 'final') return new Promise(resolve => { finish = resolve; });
    assert.ok(!events.includes('initialize'));
    return true;
  });
  assert.ok(await api.startDebugging(undefined, { ...config, preLaunchTask: '${defaultBuildTask}', postDebugTask: 'final' }));
  assert.ok(events.includes('started'));
  assert.deepEqual(calls, ['${defaultBuildTask}']);
  await api.stopDebugging();
  await turn();
  const { session } = service.snapshot();
  assert.equal(session.phase, 'stopping');
  assert.deepEqual(session.task, { phase: 'after', name: 'final' });
  assert.equal(service.update(owner, { kind: 'end', session: 1, started: true, output: '' }), false);
  assert.equal(await api.startDebugging(undefined, config), false);
  finish(false);
  await turn();
  assert.equal(service.snapshot().session, undefined);
  assert.match(service.snapshot().error, /posterior «final»/);
  assert.deepEqual(calls, ['${defaultBuildTask}', 'final']);
});

test('changing generation cancels the hook and never starts an adapter in the new workspace', async t => {
  let pending;
  const { api, config, events, service } = setup(t, true, async (_name, signal) => {
    pending = signal;
    return new Promise(() => {});
  });
  const job = api.startDebugging(undefined, { ...config, preLaunchTask: 'preparar' });
  await turn();
  service.begin([spec]);
  assert.equal(await job, false);
  assert.equal(pending.aborted, true);
  assert.equal(service.snapshot().session, undefined);
  assert.equal(service.snapshot().error, undefined);
  assert.ok(!events.includes('initialize'));
});

async function settle(read) {
  for (let i = 0; i < 200 && !read(); i++) await delay(10);
  assert.ok(read());
}

test('parallel sessions keep output, stops and lifecycle apart and share the selection with the extension', async t => {
  const { api, service, config, request, program } = setup(t);
  const view = () => service.snapshot();
  const focus = [];
  api.onDidChangeActiveDebugSession(session => focus.push(session?.name));
  assert.ok(await request('toggle', { path: program, line: 2 }));
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Uno' }));
  const first = api.activeDebugSession;
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Dos' }));
  const second = api.activeDebugSession;
  await settle(() => view().session.phase === 'paused' && view().points[0].verified);
  const [one, two] = view().sessions;
  assert.deepEqual([one.name, two.name, view().session.key], ['Uno', 'Dos', two.key]);
  api.activeDebugConsole.append('solo la segunda\n');
  await settle(() => view().output.includes('solo la segunda'));
  assert.equal(await request('next', { session: one.key }), false);
  assert.equal(await request('select', { session: two.key + 1 }), false);
  assert.equal(await request('select', { session: one.key }), true);
  assert.equal(api.activeDebugSession.id, first.id);
  assert.match(view().output, /café/);
  assert.ok(!view().output.includes('solo la segunda'));
  assert.equal(view().points[0].verified, true);
  assert.equal(await request('clear', { session: two.key }), false);
  assert.equal(await request('clear', { session: one.key }), true);
  assert.equal(view().output, '');
  assert.ok(await request('removeAll'));
  for (const session of [first, second]) assert.deepEqual(await session.customRequest('inspectStops'), { stops: [] });
  assert.ok(await request('stop', { session: one.key }));
  assert.equal(api.activeDebugSession.id, second.id);
  assert.equal(view().session.key, two.key);
  assert.match(view().output, /solo la segunda/);
  await assert.rejects(first.customRequest('inspectStops'), /inactiva/);
  await api.stopDebugging();
  assert.deepEqual(view().sessions, []);
  assert.match(view().output, /solo la segunda/);
  assert.deepEqual(focus, ['Uno', 'Dos', 'Uno', 'Dos', undefined]);
});

test('a session which fails to start leaves the focus and the controls on the running one', async t => {
  const { api, service, config, request } = setup(t);
  const focus = [];
  api.onDidChangeActiveDebugSession(session => focus.push(session?.name));
  assert.equal(await api.startDebugging(undefined, { ...config, name: 'Rota', broken: true }), false);
  assert.deepEqual(focus, []);
  assert.ok(await api.startDebugging(undefined, config));
  assert.equal(await api.startDebugging(undefined, { ...config, name: 'Rota', broken: true }), false);
  const { session, sessions, error } = service.snapshot();
  assert.match(error, /^Rota · /);
  assert.equal(session.name, 'Perfil');
  assert.equal(sessions.length, 1);
  assert.equal(api.activeDebugSession.name, 'Perfil');
  assert.deepEqual(focus, ['Perfil']);
  assert.ok(await request('stop', { session: session.key }));
});

test('concurrent launches respect the session limit and stopDebugging ends all of them', async t => {
  const { api, service, config, events } = setup(t);
  const jobs = Array.from({ length: debugLimits.sessions + 1 }, (_, i) =>
    api.startDebugging(undefined, { ...config, name: 'Sesión ' + i }));
  assert.equal((await Promise.all(jobs)).filter(Boolean).length, debugLimits.sessions);
  assert.equal(service.snapshot().sessions.length, debugLimits.sessions);
  await api.stopDebugging();
  assert.deepEqual(service.snapshot().sessions, []);
  assert.equal(events.filter(event => event === 'end').length, debugLimits.sessions);
  assert.ok(await api.startDebugging(undefined, config));
});

test('a build in progress neither takes back the selection nor survives stopDebugging', async t => {
  const signals = [];
  let complete;
  const { api, service, config, request, events } = setup(t, true, (_name, signal) => {
    signals.push(signal);
    return new Promise(resolve => { complete = resolve; });
  });
  const view = () => service.snapshot();
  const launch = name => api.startDebugging(undefined, { ...config, name, preLaunchTask: 'compilar' });
  assert.ok(await api.startDebugging(undefined, config));
  const { key } = view().session;
  const job = launch('Compilada');
  await turn();
  assert.equal(view().session.name, 'Compilada');
  assert.equal(await launch('Compilada'), false);
  assert.ok(await request('select', { session: key }));
  complete(true);
  assert.equal(await job, true);
  assert.equal(view().session.key, key);
  assert.equal(api.activeDebugSession.name, 'Perfil');
  const cancelled = launch('Cancelada');
  await turn();
  assert.equal(view().sessions.length, 3);
  await api.stopDebugging();
  assert.equal(await cancelled, false);
  assert.ok(signals[1].aborted && !signals[0].aborted);
  assert.deepEqual(view().sessions, []);
  assert.equal(events.filter(event => event === 'started').length, 2);
});

test('owners reuse private handles, follow the window when a session ends and keep late answers', async () => {
  const sent = [];
  let evaluate;
  const service = new DebugService({
    trusted: () => true, workspace: () => dir, changed() {},
    send: async (id, query) => {
      if (query.action === 'evaluate') return new Promise(resolve => { evaluate = resolve; });
      sent.push([id, query.action, query.session]);
      return true;
    },
  });
  const [one, two] = ['ensayo.uno', 'ensayo.dos'];
  service.begin([one, two].map(id => ({ id, activationEvents: ['onDebug'] })));
  const reserve = (id, session) => service.update(id, { kind: 'reserve', session, name: id, type });
  for (const args of [[one, 1], [one, 2], [two, 1]]) assert.ok(reserve(...args));
  assert.equal(reserve(two, 1), false);
  const keys = service.snapshot().sessions.map(row => row.key);
  assert.equal(new Set(keys).size, 3);
  assert.ok(await service.request({ action: 'select', session: keys[0] }));
  const answer = service.request({ action: 'evaluate', session: keys[0], expression: '1' });
  assert.ok(await service.request({ action: 'select', session: keys[2] }));
  evaluate(true);
  assert.equal(await answer, true);
  assert.equal(service.update(one, { kind: 'end', session: 1, output: '' }), true);
  assert.equal(service.snapshot().session.key, keys[2]);
  assert.equal(service.update(two, { kind: 'end', session: 1, output: '' }), true);
  assert.equal(service.snapshot().session.key, keys[1]);
  assert.deepEqual(sent, [[one, 'select', 1], [two, 'select', 1], [one, 'select', 2]]);
});
