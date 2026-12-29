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
function setup(t, trusted = true) {
  const state = { trusted, provider: { provideTasks: () => [] } };
  const activated = [], launches = [], terminal = [];
  const service = new TaskService({
    trusted: () => state.trusted, changed() {}, workspace: () => process.cwd(),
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
