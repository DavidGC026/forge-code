'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TaskService } = require('../../dist-electron/extensions/application/task-service.js');
const { HostFeatures } = require('../../dist-electron/extension-host/features.js');
const { taskLaunch } = require('../../dist-electron/extension-host/task-launch.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { effectiveActivationEvents, parseActivationEvent } = require('../../dist-electron/extensions/domain/activation-events.js');
const { Task, TaskScope, TaskGroup, ShellExecution, ProcessExecution, CustomExecution } =
  require('../../dist-electron/extension-host/vscode-api/task-types.js');
const { EventEmitter } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const turn = () => new Promise(resolve => setImmediate(resolve));
const owner = 'test.tareas';
const records = [{ id: owner, taskDefinitions: [{ type: 'local' }] }];
const build = execution => new Task({ type: 'local' }, TaskScope.Workspace, 'Compilar', 'Taller', execution);
function setup(t, trusted = true, project) {
  const state = { trusted, provider: { provideTasks: () => [] } };
  const activated = [], launches = [], terminal = [];
  const service = new TaskService({
    project, trusted: () => state.trusted, changed() {}, workspace: () => process.cwd(),
    activate: async (id, reason) => {
      activated.push([id, reason]);
      state.registration ??= tasks.registerTaskProvider('local', state.provider);
    },
    send: async (id, payload) => host.accept(id, { name: 'tasks', payload }),
  });
  const exit = (handle, reason, code) => host.accept(owner, { name: 'terminal', payload: { kind: 'exit', handle, reason, code } });
  const host = new HostFeatures({
    warn() {},
    send: async (id, method, event) => {
      if (method === 'tasks.configured') return service.configuredFor(id, event);
      if (method === 'tasks') return service.update(id, event);
      assert.equal(method, 'terminal');
      terminal.push(event);
      if (event.action === 'create') {
        launches.push(event);
        return { id: 'terminal', pid: event.options.virtual ? undefined : 11 };
      }
      if (event.action === 'dispose') exit(event.handle, 4);
      if (event.action === 'end') exit(event.handle, 2, event.code);
      return true;
    },
  }, trusted, process.cwd());
  service.begin(records);
  const tasks = host.api(owner).tasks;
  const refresh = () => service.request({ action: 'refresh' });
  t.after(() => { host.release(); service.begin([]); });
  return { state, tasks, activated, launches, terminal, exit, service, host, refresh };
}

test('task definitions activate their owner and survive a registry round trip', () => {
  const manifest = new VscodeManifestReader().read(JSON.stringify({
    publisher: 'test', name: 'tareas', version: '1.0.0', main: './main.js',
    contributes: { taskDefinitions: [{ type: 'local', required: ['file', 7] }, { type: 'local' }, { type: 'bad type' }] },
  }));
  const entry = decodeInstalledExtensionRecord(owner, { ...manifest, dir: '/fixture' });
  assert.deepEqual(entry.taskDefinitions, [{ type: 'local', required: ['file'] }]);
  assert.ok(effectiveActivationEvents(entry).includes('onTaskType:local'));
  assert.deepEqual(parseActivationEvent('onTaskType:local'), { kind: 'task', type: 'local' });
});

test('provider tickets expire, options stay private and lifecycle events preserve execution identity', async t => {
  const { state, tasks, service, activated, launches, exit, refresh, host } = setup(t);
  const task = build();
  task.group = TaskGroup.Build;
  const events = [];
  state.provider = {
    provideTasks(token) { assert.equal(token.isCancellationRequested, false); return [task]; },
    resolveTask(item) {
      assert.equal(currentExtension(), owner);
      item.execution = new ProcessExecution('demo', ['a b', '$FOO'], { env: { FOO: 'private' } });
      return item;
    },
  };
  tasks.onDidStartTask(({ execution }) => events.push([execution, 'start']));
  tasks.onDidStartTaskProcess(({ execution, processId }) => events.push([execution, processId]));
  tasks.onDidEndTaskProcess(({ execution, exitCode }) => events.push([execution, exitCode]));
  tasks.onDidEndTask(({ execution }) => events.push([execution, 'end']));
  assert.equal(await refresh(), true);
  assert.deepEqual(activated, [[owner, 'onTaskType:local']]);
  const stale = service.snapshot().tasks[0].key;
  await refresh();
  assert.equal(await service.request({ action: 'run', key: stale }), false);
  assert.deepEqual(await host.api('other').tasks.fetchTasks(), []);
  assert.deepEqual(await tasks.fetchTasks({ type: 'other' }), []);
  assert.deepEqual(await tasks.fetchTasks({ type: 'local' }), [task]);
  const card = service.snapshot().tasks[0];
  assert.equal(card.group, 'build');
  assert.ok(await service.request({ action: 'run', key: card.key }));
  await turn();
  assert.equal(launches[0].options.env.FOO, 'private');
  assert.deepEqual(launches[0].options.shellArgs, ['a b', '$FOO']);
  assert.equal(service.snapshot().runs[0].status, 'running');
  assert.ok(!JSON.stringify(service.snapshot()).includes('private'));
  const [execution] = tasks.taskExecutions;
  exit(launches[0].handle, 2, 5);
  await turn();
  assert.deepEqual(events.map(event => event[1]), ['start', 11, 5, 'end']);
  assert.ok(events.every(event => event[0] === execution));
  assert.equal(tasks.taskExecutions.length, 0);
  assert.equal(service.snapshot().runs[0].status, 'failed');
  state.registration.dispose();
  assert.deepEqual(service.snapshot().tasks, []);
});

test('custom tasks close once, publish exit code and omit process events', async t => {
  const { tasks, service, terminal } = setup(t);
  const write = new EventEmitter(), end = new EventEmitter();
  let opened = 0, closed = 0, processes = 0;
  tasks.onDidStartTaskProcess(() => processes++);
  await tasks.executeTask(build(new CustomExecution(async definition => ({
    onDidWrite: write.event, onDidClose: end.event,
    open() { opened++; write.fire(definition.type); end.fire(0); },
    close() { closed++; },
  }))));
  await turn();
  assert.deepEqual([opened, closed, processes], [1, 1, 0]);
  assert.equal(terminal.find(event => event.action === 'write').text, 'local');
  assert.equal(service.snapshot().runs[0].status, 'success');
});

test('stop is scoped to live executions and revocation blocks direct runs before any launch', async t => {
  const { tasks, service, state, launches } = setup(t);
  const command = build(new ShellExecution('echo demo'));
  await tasks.executeTask(command);
  await turn();
  const { key } = service.snapshot().runs[0];
  assert.equal(await service.request({ action: 'stop', key }), true);
  await turn();
  assert.equal(service.snapshot().runs[0].status, 'cancelled');
  assert.equal(await service.request({ action: 'stop', key }), false);
  state.trusted = false;
  await assert.rejects(tasks.executeTask(command), /rechazada/);
  assert.equal(launches.length, 1);
  assert.equal(service.snapshot().runs.length, 0);
  const restricted = setup(t, false);
  await assert.rejects(restricted.tasks.executeTask(command), /confianza/);
  assert.equal(await restricted.refresh(), false);
});

test('generation changes invalidate in-flight lists and previous requests', async t => {
  const { state, service, refresh } = setup(t);
  let resolve;
  state.provider.provideTasks = () => new Promise(accept => { resolve = accept; });
  const pending = refresh();
  await turn();
  service.begin(records);
  resolve([build()]);
  assert.equal(await pending, false);
  assert.deepEqual(service.snapshot().tasks, []);
  assert.equal(service.update('foreign', { kind: 'register', type: 'a', registration: 1 }), false);
  assert.equal(service.update(owner, { kind: 'end', run: 1 }), false);
  assert.equal(await service.request({ action: 'run', key: 0 }), false);
});

test('POSIX quoting preserves literal arguments and expands workspace paths', async () => {
  const execution = new ShellExecution('printf', ['%s\\n', "uno ' dos", '$VAR', '${workspaceFolderBasename}'],
    { executable: '/bin/sh', cwd: '${workspaceFolder}', env: { ROOT: '${workspaceRoot}' } });
  const launch = await taskLaunch(build(execution), '/folder/a b');
  assert.equal(launch.cwd, '/folder/a b');
  assert.equal(launch.env.ROOT, launch.cwd);
  assert.deepEqual(launch.shellArgs, ['-c', "'printf' '%s\\n' 'uno '\\'' dos' '$VAR' 'a b'"]);
});

function configuredProject() {
  const { readProjectTasks } = require('../../dist-electron/extensions/domain/project-tasks.js');
  const tasks = [
    { label: 'Configurar', type: 'local', id: 'local-1', group: 'build', presentation: { reveal: 'never' } },
    { label: 'Falta campo', type: 'local' },
    { label: 'Ajena', type: 'another', id: 'other' },
    { label: 'Proceso', type: 'process', command: 'private' },
    { label: 'Encadenada', type: 'local', id: 'local-2', dependsOn: 'Configurar' },
  ];
  return { read: async () => readProjectTasks({ tasks }, '.vscode', process.platform), activeFile: () => null,
    prepare() { throw new Error('No process expected'); }, launch() { assert.fail('No process expected'); } };
}
const configuredRecords = [{ id: owner, taskDefinitions: [{ type: 'local', required: ['id'] }] }, { id: 'other' }];

test('configured task resolution is scoped to one matching provider and yields just one project execution', async t => {
  const { state, tasks, exit, service, refresh, launches } = setup(t, true, configuredProject());
  service.begin(configuredRecords);
  state.provider = { provideTasks: () => [build(new ProcessExecution('demo'))], resolveTask(item) {
    assert.equal(item.scope.uri.fsPath, process.cwd());
    assert.equal(item.group?.id, 'build');
    assert.deepEqual(item.definition, { type: 'local', id: 'local-1' });
    assert.equal(item.execution, undefined);
    item.execution = new ProcessExecution('demo', ['value']);
    return item;
  } };
  await refresh();
  assert.deepEqual((await tasks.fetchTasks()).map(item => item.name), ['Configurar', 'Compilar']);
  assert.deepEqual(await service.configuredFor('other', ['local']), []);
  const execute = name => service.request({ action: 'run', key: service.snapshot().tasks.find(item => item.name === name).key });
  assert.equal(await execute('Falta campo'), false);
  assert.equal(await execute('Ajena'), false);
  assert.ok(await execute('Configurar'));
  await turn();
  assert.equal(launches.length, 1);
  assert.equal(service.snapshot().runs.length, 1);
  assert.equal(service.snapshot().runs[0].name, 'Configurar');
  assert.equal(service.monitor(owner, launches[0].taskRun, process.cwd()), undefined);
  assert.equal(service.monitor(owner, launches[0].taskRun, process.cwd()), null);
  exit(launches[0].handle, 2, 0);
  await turn();
  assert.equal(service.snapshot().runs[0].status, 'success');
  service.update('other', { kind: 'register', registration: 42, type: 'local' });
  assert.deepEqual((await tasks.fetchTasks()).map(t => t.name), ['Compilar']);
  assert.equal(await execute('Configurar'), false);
});

test('named provider tasks activate on demand, reject a replaced definition and propagate abort to their terminal', async t => {
  const { state, service, activated, terminal, launches } = setup(t, true, configuredProject());
  service.begin(configuredRecords);
  let replace = true;
  state.provider = { provideTasks() { return []; }, resolveTask(item) {
    if (replace) item.definition = { ...item.definition };
    item.execution = new ProcessExecution('demo');
    return item;
  } };
  const source = new AbortController();
  assert.equal(await service.runNamed('Configurar', source.signal), false);
  assert.equal(launches.length, 0);
  assert.deepEqual(activated, [[owner, 'onTaskType:local']]);
  replace = false;
  const job = service.runNamed('Configurar', source.signal);
  await turn();
  assert.equal(launches.length, 1);
  source.abort();
  assert.equal(await job, false);
  assert.equal(terminal.at(-1).action, 'dispose');
  assert.equal(service.snapshot().runs[0].status, 'cancelled');
});

test('cancelling while resolveTask is pending blocks the late start, even from the correct provider', async t => {
  const { state, service, launches } = setup(t, true, configuredProject());
  let release;
  state.provider = { provideTasks() { return []; }, async resolveTask(item) {
    await new Promise(resolve => { release = resolve; });
    item.execution = new ProcessExecution('demo');
    return item;
  } };
  const source = new AbortController();
  const job = service.runNamed('Configurar', source.signal);
  await turn();
  source.abort();
  assert.equal(await job, false);
  release();
  await turn();
  assert.deepEqual(launches, []);
  assert.equal(service.snapshot().runs.length, 1);
  assert.equal(service.snapshot().runs[0].status, 'cancelled');
});
