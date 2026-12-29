'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { readProjectTasks, projectTaskOwner } = require('../../dist-electron/extensions/domain/project-tasks.js');
const { taskPlan, runTaskPlan, selectTask } = require('../../dist-electron/extensions/application/task-plans.js');
const { projectLaunch } = require('../../dist-electron/extensions/infrastructure/project-task-launch.js');
const { projectTaskFile } = require('../../dist-electron/extensions/infrastructure/project-task-file.js');
const { ProjectTerminal } = require('../../dist-electron/extensions/application/project-terminal.js');
const { TaskService } = require('../../dist-electron/extensions/application/task-service.js');
const { TerminalExitReason } = require('../../dist-electron/extensions/domain/terminals.js');

const parse = (tasks, global = {}, platform = 'linux') => readProjectTasks({ version: '2.0.0', ...global, tasks }, '.vscode', platform);
const command = (label, more) => ({ type: 'process', label, command: 'demo', ...more });
const turn = () => new Promise(resolve => setImmediate(resolve));

test('project tasks accept bounded options, platform choices and build groups without running folderOpen', () => {
  const catalog = parse([command('compilar', {
    args: ['-l'], windows: { command: 'windows', options: { env: { SECOND: '2' } } },
    group: { kind: 'build', isDefault: true }, runOptions: { runOn: 'folderOpen' }, problemMatcher: '$gcc',
  })], { options: { cwd: 'sub', env: { FIRST: '1' } }, presentation: { reveal: 'never' } }, 'win32');
  assert.deepEqual(catalog.warnings, []);
  const task = selectTask(catalog.tasks, '${defaultBuildTask}');
  assert.equal(task.label.group, 'build');
  assert.equal(task.reveal, false);
  assert.deepEqual(task.command, { command: 'windows', args: ['-l'], env: { FIRST: '1', SECOND: '2' }, cwd: 'sub' });
  assert.deepEqual(task.matches, ['$gcc']);
  assert.equal(task.runOptions, undefined);
  assert.equal(parse([command('mac', { osx: { command: 'osx' } })], {}, 'darwin').tasks[0].command.command, 'osx');
});

test('invalid definitions, duplicate names and unsupported watch tasks never turn into executable commands', () => {
  const bad = [null, {}, command('dup'), command('dup', { command: 'other' }), command('bg', { isBackground: true }),
    command('args', { args: [null] }), command('too long', { args: Array(520).fill('x') }),
    command(' bad'), command('x', { command: 'bad\0value' }), command('x', { options: { cwd: {} } }),
    command('x', { options: { env: { 'A=B': 'c' } } }), command('x', { dependsOrder: 'unknown' }),
    command('x', { dependsOn: Array(40).fill('a') }), command('x', { linux: 6 }),
    command('y', { problemMatcher: { regexp: 'a' } }), command('z', { options: { shell: { executable: 'foo' } } })];
  const result = parse([...bad, command('ok')]);
  assert.equal(result.warnings.length, 1);
  assert.deepEqual(result.tasks.map(t => t.label.name), ['ok']);
  assert.equal(parse([command('ok')], { version: '0.1.0' }).tasks.length, 0);
  assert.equal(parse(Array(257).fill(command('ok'))).tasks.length, 0);
  assert.throws(() => selectTask(result.tasks, '${defaultBuildTask}'));
});

test('task files are JSONC with an explicit Forge override, no directory or file links, no fallback after errors', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-project-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  assert.deepEqual(await projectTaskFile(dir), { tasks: [], warnings: [] });
  for (const folder of ['.vscode', '.forge']) {
    fs.mkdirSync(path.join(dir, folder));
    fs.writeFileSync(path.join(dir, folder, 'tasks.json'), '// ensayo\n' + JSON.stringify({ tasks: [command(folder)] }));
    assert.deepEqual((await projectTaskFile(dir)).tasks.map(t => t.label.name), [folder]);
  }
  const file = path.join(dir, '.forge', 'tasks.json');
  for (const data of ['{bad', ' '.repeat(1024 * 1024) + '{}']) {
    fs.writeFileSync(file, data);
    const result = await projectTaskFile(dir);
    assert.deepEqual(result.tasks, []);
    assert.ok(result.warnings.length);
  }
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(dir, '.vscode', 'tasks.json'), file);
  assert.deepEqual((await projectTaskFile(dir)).tasks, []);
  fs.rmSync(path.dirname(file), { recursive: true });
  fs.symlinkSync(path.join(dir, '.vscode'), path.dirname(file), 'dir');
  assert.deepEqual((await projectTaskFile(dir)).tasks, []);
});

test('project arguments substitute once, retain spaces and quotes and keep file names out of shell syntax', () => {
  const root = "/tmp/un sitio d'agua";
  const file = root + '/sub/datos $HOME; caso.txt';
  const raw = { command: 'printf', args: ['%s\\n', '${workspaceFolder}', '${relativeFile}', '${fileBasenameNoExtension}', '$HOME'],
    options: { cwd: '${fileDirname}', env: { X: '${fileExtname}' } } };
  const launch = type => projectLaunch(parse([command('qa', { ...raw, type })]).tasks[0], root, file);
  const processRun = launch('process');
  assert.equal(processRun.cwd, root + '/sub');
  assert.equal(processRun.env.X, '.txt');
  assert.deepEqual(processRun.shellArgs, ['%s\\n', root, file.slice(root.length + 1), 'datos $HOME; caso', '$HOME']);
  if (process.platform !== 'win32') {
    const shell = launch('shell');
    assert.equal(execFileSync(shell.shellPath, shell.shellArgs, { encoding: 'utf8' }), processRun.shellArgs.slice(1).join('\n') + '\n');
  }
  const bad = name => projectLaunch(parse([command('qa', { args: [name] })]).tasks[0], root, '/tmp/other');
  assert.throws(() => bad('${file}'), /archivo/);
  for (const name of ['${input:xxx}', '${command:foo}', '${toString}', '${env:X}']) assert.throws(() => bad(name), /variable/);
  const direct = parse([{ type: 'shell', label: 'shell', command: 'cat ${file}' }]).tasks[0];
  assert.throws(() => projectLaunch(direct, root, file), /argumentos/);
});

test('the entire plan is checked first, a shared prerequisite runs once, parallel branches finish before their parent', async () => {
  const { tasks } = parse([command('uno'), command('dos', { dependsOn: 'uno' }), command('tres', { dependsOn: 'uno' }),
    { label: 'todos', dependsOn: ['dos', 'tres'] }, { label: 'ciclo', dependsOn: ['uno', 'ciclo'] },
    { label: 'falta', dependsOn: 'no' }, { label: 'única', type: 'especial' }]);
  const plan = name => taskPlan(tasks, selectTask(tasks, name), t => !t.definition);
  assert.throws(() => plan('ciclo'), /circular/);
  assert.throws(() => plan('falta'), /única/);
  assert.throws(() => plan('única'), /proveedor/);
  const seen = [], source = new AbortController();
  assert.equal(await runTaskPlan(plan('todos'), source.signal, async (t, ready) => {
    if (!await ready()) return false;
    if (t.label.name === 'dos') await turn();
    seen.push(t.label.name);
    return true;
  }), true);
  assert.deepEqual(seen, ['uno', 'tres', 'dos', 'todos']);
  const deep = parse(Array.from({ length: 19 }, (_, i) => command(String(i), i ? { dependsOn: String(i - 1) } : {}))).tasks;
  assert.throws(() => taskPlan(deep, deep.at(-1), () => true), /Demasiadas/);
});

test('project terminals settle once on exit and cancel outstanding creation on abort', async () => {
  const calls = [];
  const bridge = new ProjectTerminal(async (...event) => { calls.push(event); return true; });
  const source = new AbortController();
  const first = bridge.run(11, {}, source.signal);
  bridge.accept({ kind: 'active', handle: 11 });
  bridge.accept({ kind: 'exit', handle: 11, reason: TerminalExitReason.Process, code: 8 });
  bridge.accept({ kind: 'exit', handle: 11, reason: TerminalExitReason.User });
  assert.deepEqual(await first, { code: 8, cancelled: false });
  const second = bridge.run(12, {}, source.signal);
  source.abort();
  assert.deepEqual(await second, { cancelled: true });
  assert.equal(calls[1][2].aborted, true);
  assert.deepEqual(calls.map(([id, event]) => [id, event.handle, event.action]), [
    [projectTaskOwner, 11, 'create'], [projectTaskOwner, 12, 'create'], [projectTaskOwner, 12, 'dispose'],
  ]);
});

function harness() {
  const state = { trust: true, root: '/workspace', launched: [], reads: 0, code: 0 };
  const catalog = parse([command('uno'), command('dos'), command('tres', { dependsOrder: 'sequence',
    dependsOn: ['uno', 'dos'], group: { kind: 'build', isDefault: true } })]);
  const service = new TaskService({
    changed() {}, trusted: () => state.trust, workspace: () => state.root,
    project: { read: async () => { state.reads++; return catalog; }, prepare: projectLaunch, activeFile: () => null,
      async launch(_, command, signal) {
        state.launched.push(command.name);
        if (state.pause) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        return { code: state.code };
      } },
  });
  service.begin([]);
  const execute = (id = '${defaultBuildTask}') => service.runNamed(id, new AbortController().signal);
  return { service, state, execute };
}

test('nonzero exits stop a sequence, the debugger reads current offers, and trust gates discovery', async () => {
  const { service, state, execute } = harness();
  state.code = 1;
  assert.equal(await execute(), false);
  assert.deepEqual(state.launched, ['Proyecto · uno']);
  state.code = 0;
  assert.equal(await execute(), true);
  assert.deepEqual(state.launched.slice(1), ['Proyecto · uno', 'Proyecto · dos', 'Proyecto · tres']);
  assert.equal(state.reads, 2);
  assert.equal(await execute('missing'), false);
  state.trust = false;
  assert.equal(await execute(), false);
  assert.equal(await service.request({ action: 'refresh' }), false);
  assert.equal(state.reads, 3);
  assert.deepEqual(service.snapshot().runs, []);
  assert.equal(service.update(projectTaskOwner, { kind: 'running', run: 1 }), false);
});

test('cancelling a child stops the full plan and a workspace reset prevents stale results', async () => {
  const { service, state, execute } = harness();
  state.pause = true;
  const job = execute();
  await turn();
  const child = service.snapshot().runs.find(r => r.name === 'uno');
  assert.ok(await service.request({ action: 'stop', key: child.key }));
  assert.equal(await job, false);
  assert.ok(service.snapshot().runs.every(run => run.status === 'cancelled'));
  const another = execute();
  await turn();
  service.begin([]);
  assert.equal(await another, false);
  assert.deepEqual(service.snapshot().runs, []);
  assert.equal(state.launched.length, 2);
});
