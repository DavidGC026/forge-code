'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DebugService } = require('../../dist-electron/extensions/application/debug-service.js');
const { readCompounds } = require('../../dist-electron/extensions/domain/debug.js');
const { projectCompounds } = require('../../dist-electron/extensions/infrastructure/project-compounds.js');
const { debugLimits } = require('../../dist-electron/extensions/domain/debug-session.js');
const { dir, owner, type, setup, settle, turn } = require('./helpers/debug-harness.cjs');

const merged = { consoleMode: 1 };
const names = service => service.snapshot().sessions.map(row => [row.name, row.depth]);

test('an adapter can start children of its own type, without repeating the tasks of the parent', async t => {
  const tasks = [];
  const { api, config, service, program } = setup(t, true, async name => { tasks.push(name); return true; });
  assert.ok(await api.startDebugging(undefined, { ...config, preLaunchTask: 'compilar' }));
  const parent = api.activeDebugSession;
  const spawn = args => parent.customRequest('spawnChild', args);
  const child = { name: 'Proceso 42', type: 'otro', program, stopOnEntry: true, preLaunchTask: 'compilar' };
  assert.deepEqual(await spawn({ request: 'attach', configuration: child }), { started: true, message: undefined });
  const session = api.activeDebugSession;
  assert.equal(session.parentSession, parent);
  assert.deepEqual([session.type, session.name, session.configuration.request], [type, 'Proceso 42', 'attach']);
  assert.deepEqual(tasks, ['compilar']);
  assert.deepEqual(names(service), [['Perfil', 0], ['Proceso 42', 1]]);
  for (const args of [{ request: 'run', configuration: child }, { configuration: child }]) {
    const answer = await spawn(args);
    assert.equal(answer.started, false);
    assert.match(answer.message, /hija/);
  }
  assert.ok(await spawn({ request: 'launch' }), 'the name of the parent is enough');
  await api.stopDebugging();
  assert.deepEqual(names(service), []);
});

test('stopping the parent ends the whole tree and refuses children requested late', async t => {
  const { api, config, service, request } = setup(t);
  assert.ok(await api.startDebugging(undefined, config));
  const parent = api.activeDebugSession;
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Hija' }, parent));
  const child = api.activeDebugSession;
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Nieta' }, { parentSession: child }));
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Aparte' }));
  assert.deepEqual(names(service), [['Perfil', 0], ['Hija', 1], ['Nieta', 2], ['Aparte', 0]]);
  const [{ key }] = service.snapshot().sessions;
  assert.ok(await request('select', { session: key }));
  const stopped = request('stop', { session: key });
  assert.equal(await api.startDebugging(undefined, { ...config, name: 'Tarde' }, parent), false);
  assert.ok(await stopped);
  assert.deepEqual(names(service), [['Aparte', 0]]);
  assert.equal(await api.startDebugging(undefined, config, { parentSession: child }), false);
  assert.equal(api.activeDebugSession.name, 'Aparte');
});

test('a child ends alone, unless its lifecycle belongs to the parent', async t => {
  const { api, config, service, request } = setup(t);
  assert.ok(await api.startDebugging(undefined, { ...config, stopOnEntry: false }));
  const parent = api.activeDebugSession;
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Libre' }, parent));
  assert.ok(await request('stop', { session: service.snapshot().session.key }));
  assert.deepEqual(names(service), [['Perfil', 0]]);
  const managed = { parentSession: parent, lifecycleManagedByParent: true };
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Ligada' }, managed));
  await settle(() => service.snapshot().session.phase === 'paused');
  assert.equal(service.snapshot().session.name, 'Ligada');
  assert.ok(await request('stop', { session: service.snapshot().session.key }));
  assert.deepEqual(names(service), []);
});

test('when the parent finishes by itself only managed children follow it, and the others keep the console', async t => {
  const { api, config, service } = setup(t);
  assert.ok(await api.startDebugging(undefined, { ...config, stopOnEntry: false }));
  const parent = api.activeDebugSession;
  api.activeDebugConsole.append('de la principal\n');
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Ligada', stopOnEntry: false }, { parentSession: parent, lifecycleManagedByParent: true }));
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Libre' }, { parentSession: parent, ...merged }));
  api.activeDebugConsole.append('de la hija\n');
  await settle(() => service.snapshot().output.includes('de la hija'));
  assert.equal(service.snapshot().session.name, 'Libre');
  assert.match(service.snapshot().output, /de la principal/);
  await parent.customRequest('terminate');
  await settle(() => service.snapshot().sessions.length === 1);
  assert.deepEqual(names(service), [['Libre', 0]]);
  api.activeDebugConsole.append('sigue\n');
  await settle(() => service.snapshot().output.includes('sigue'));
  assert.match(service.snapshot().output, /de la principal[^]*de la hija[^]*sigue/);
  await api.stopDebugging();
  assert.match(service.snapshot().output, /sigue/);
});

test('children do not take the selection from a paused or unrelated session, a pause in the tree does', async t => {
  const { api, config, service, request } = setup(t);
  const idle = { ...config, stopOnEntry: false };
  const phase = name => service.snapshot().sessions.find(row => row.name === name)?.phase;
  assert.ok(await api.startDebugging(undefined, idle));
  const parent = api.activeDebugSession;
  assert.ok(await api.startDebugging(undefined, { ...idle, name: 'Aparte' }));
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Hija' }, parent));
  await settle(() => phase('Hija') === 'paused');
  assert.equal(service.snapshot().session.name, 'Aparte');
  assert.equal(api.activeDebugSession.name, 'Aparte');
  const [root, child] = service.snapshot().sessions;
  assert.ok(await request('select', { session: child.key }));
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Otra hija' }, parent));
  assert.equal(service.snapshot().session.name, 'Hija');
  await request('continue', { session: child.key });
  await settle(() => phase('Hija') === 'running');
  assert.ok(await request('select', { session: root.key }));
  await api.startDebugging(undefined, { ...config, name: 'Última' }, parent);
  await settle(() => phase('Última') === 'paused');
  assert.equal(service.snapshot().session.name, 'Última');
  await settle(() => api.activeDebugSession.name === 'Última');
});

test('compounds are read from launch.json as names, and entries with an invalid shape are dropped', async t => {
  const { root } = setup(t);
  assert.deepEqual(await projectCompounds(root), []);
  fs.mkdirSync(path.join(root, '.vscode'));
  const file = path.join(root, '.vscode', 'launch.json');
  fs.writeFileSync(file, '{ // all\n "compounds": [{ "name": "Todo", "configurations": ["Uno", { "name": "Dos" }], "stopAll": true, "env": {"A":"b"} },], }');
  assert.deepEqual(await projectCompounds(root), [{ name: 'Todo', members: ['Uno', 'Dos'], stopAll: true }]);
  const valid = { name: 'Todo', configurations: ['Uno'] };
  assert.deepEqual(readCompounds([valid, valid, { name: 'Vacío', configurations: [] }, { configurations: ['Uno'] },
    { name: 'Tipo', configurations: ['Uno', 3] }, { name: 'Repetido', configurations: ['Uno', 'Uno'] },
    { name: 'Tarea', configurations: ['Uno'], preLaunchTask: {} }, null,
    { name: 'Exceso', configurations: Array.from({ length: debugLimits.sessions + 1 }, (_, i) => 'C' + i) }]),
  [{ name: 'Todo', members: ['Uno'], stopAll: false }]);
  fs.writeFileSync(file, '{');
  await assert.rejects(projectCompounds(root));
});

function compound(t, runTask, options) {
  const ctx = setup(t, true, runTask, { compounds: async () => [
    { name: 'Todo', members: ['Uno', 'Dos'], stopAll: false, ...options },
    { name: 'Roto', members: ['Uno', 'Ausente'], stopAll: false },
  ] });
  fs.mkdirSync(path.join(ctx.root, '.vscode'));
  fs.writeFileSync(path.join(ctx.root, '.vscode', 'launch.json'), JSON.stringify({
    configurations: ['Uno', 'Dos'].map(name => ({ ...ctx.config, name })),
  }));
  const key = name => ctx.service.snapshot().choices.find(row => row.name === name).key;
  return { ...ctx, launch: name => ctx.request('launch', { key: key(name) }) };
}

test('a compound runs its task once and starts every member, which can be stopped one by one', async t => {
  const tasks = [];
  const { service, request, launch } = compound(t, async name => { tasks.push(name); return true; }, { before: 'compilar' });
  assert.ok(await request('refresh'));
  assert.deepEqual(service.snapshot().choices.filter(row => row.from === 'compound').map(row => [row.name, row.members, row.owner]),
    [['Todo', ['Uno', 'Dos'], ''], ['Roto', ['Uno', 'Ausente'], '']]);
  assert.equal(await launch('Roto'), false);
  assert.match(service.snapshot().error, /«Ausente»/);
  assert.deepEqual(names(service), []);
  assert.ok(await launch('Todo'));
  assert.equal(service.snapshot().error, undefined);
  assert.deepEqual(tasks, ['compilar']);
  assert.deepEqual(names(service).sort(), [['Dos', 0], ['Uno', 0]]);
  assert.deepEqual(service.snapshot().sessions[0].group, { name: 'Todo', stopAll: false });
  assert.ok(await request('stop', { session: service.snapshot().session.key }));
  assert.equal(service.snapshot().sessions.length, 1);
});

test('stopAll ends the members and their children from any of them', async t => {
  const { api, config, service, request, launch } = compound(t, undefined, { stopAll: true });
  await request('refresh');
  assert.ok(await launch('Todo'));
  const parent = api.activeDebugSession;
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Hija' }, parent));
  assert.ok(await api.startDebugging(undefined, { ...config, name: 'Aparte' }));
  const child = service.snapshot().sessions.find(row => row.name === 'Hija');
  assert.deepEqual(child.group, { name: 'Todo', stopAll: true });
  assert.ok(await request('select', { session: child.key }));
  assert.ok(await request('stop', { session: child.key }));
  assert.deepEqual(names(service), [['Aparte', 0]]);
});

test('the shared task can be cancelled, and a change of workspace forgets the compound', async t => {
  const signals = [];
  const { service, request, launch, events } = compound(t, (_name, signal) => {
    signals.push(signal);
    return new Promise(() => {});
  }, { before: 'compilar' });
  await request('refresh');
  const job = launch('Todo');
  await turn();
  const { preparing } = service.snapshot();
  assert.deepEqual([preparing.name, preparing.task], ['Todo', 'compilar']);
  assert.equal(await launch('Todo'), false);
  assert.equal(await request('cancel', { key: preparing.key + 1 }), false);
  assert.ok(await request('cancel', { key: preparing.key }));
  assert.equal(await job, false);
  assert.ok(signals[0].aborted);
  assert.equal(service.snapshot().preparing, undefined);
  const late = launch('Todo');
  await turn();
  service.begin([]);
  assert.equal(await late, false);
  assert.ok(signals[1].aborted);
  assert.equal(service.snapshot().error, undefined);
  assert.ok(!events.includes('initialize'));
});

test('a compound needs room for all its members before starting any of them', async t => {
  const { api, config, service, request, launch } = compound(t);
  await request('refresh');
  for (let i = 1; i < debugLimits.sessions; i++) assert.ok(await api.startDebugging(undefined, { ...config, name: 'S' + i }));
  assert.equal(await launch('Todo'), false);
  assert.match(service.snapshot().error, /Necesita 2/);
  assert.equal(service.snapshot().sessions.length, debugLimits.sessions - 1);
});

test('an extension cannot join a compound or adopt the session of another one', async () => {
  const launches = [];
  const service = new DebugService({
    trusted: () => true, workspace: () => dir, changed() {}, activate: async () => {},
    compounds: async () => [{ name: 'Todo', members: ['Uno'], stopAll: false }],
    send: async (id, query) => {
      if (query.action === 'list') return id === owner ? [{ name: 'Uno', type, ticket: 1, from: 'project' }] : [];
      if (query.action !== 'launch') return true;
      launches.push(query.group);
      const reserve = (who, session, extra) => !!service.update(who, { kind: 'reserve', name: 'Uno', type, session, ...extra });
      assert.equal(reserve('ensayo.otro', 1, { group: query.group }), false);
      assert.equal(reserve(owner, 1, { group: query.group + 1 }), false);
      assert.equal(reserve(owner, 1, { group: query.group }), true);
      assert.equal(reserve(owner, 2, { group: query.group }), false, 'one launch gives one session');
      assert.equal(reserve('ensayo.otro', 2, { parent: 1 }), false);
      return true;
    },
  });
  service.begin([owner, 'ensayo.otro'].map(id => ({ id, activationEvents: ['onDebug'] })));
  assert.ok(await service.request({ action: 'refresh' }));
  const { key } = service.snapshot().choices.find(row => row.from === 'compound');
  assert.ok(await service.request({ action: 'launch', key }));
  assert.equal(launches.length, 1);
  assert.equal(service.snapshot().sessions.length, 1);
});
