const v = require('vscode');

exports.activate = context => {
  const events = [];
  let clean = false;
  const env = { TEST_VAR: 'valor de ensayo' };
  const task = (id, name, execution) => new v.Task({ type: 'ensayo', id }, v.TaskScope.Workspace, name, 'Taller', execution);
  function direct() {
    const build = task('process', 'Argumentos', new v.ProcessExecution('/usr/bin/printf',
      ['%s\\n', 'uno y dos', '$TEST_VAR', '${workspaceFolderBasename}'], { cwd: '${workspaceFolder}', env }));
    build.detail = 'Imprime cada argumento en una línea';
    build.group = v.TaskGroup.Build;
    return build;
  }
  context.subscriptions.push(
    v.tasks.registerTaskProvider('ensayo', {
      provideTasks() {
        const custom = task('custom', 'Revisión', new v.CustomExecution(async def => {
          const out = new v.EventEmitter(), end = new v.EventEmitter();
          return {
            onDidWrite: out.event, onDidClose: end.event,
            open() {
              if (!clean) {
                out.fire('\x1b[33mtareas.txt:3:1-5: warning QA7: Falta publicar\x1b[0m\r\n');
                out.fire('../fuera.txt:2:1-5: error QA8: Fuera de la carpeta\r\n');
              }
              out.fire('Final de ' + def.id + '\r\n');
              end.fire(clean ? 0 : 4);
              clean = !clean;
            },
            close() { out.dispose(); end.dispose(); },
          };
        }));
        custom.problemMatchers = ['$revision'];
        custom.group = v.TaskGroup.Test;
        return [direct(), task('shell', 'Intérprete'), custom,
          task('long', 'Espera', new v.ProcessExecution('/bin/sleep', ['90']))];
      },
      resolveTask(item) {
        events.push('resuelta');
        item.execution = new v.ShellExecution('printf "%s\\n" "$TEST_VAR"', { executable: '/bin/sh', env });
        return item;
      },
    }),
    v.tasks.onDidStartTask(({ execution }) => events.push('inicio ' + execution.task.definition.id)),
    v.tasks.onDidStartTaskProcess(({ processId }) => events.push(processId > 0 ? 'pid' : 'sin pid')),
    v.tasks.onDidEndTaskProcess(({ exitCode }) => events.push('salida ' + exitCode)),
    v.tasks.onDidEndTask(({ execution }) => events.push('fin ' + execution.task.definition.id)),
    v.commands.registerCommand('fixture.tasks.stats', async () => ({
      count: (await v.tasks.fetchTasks({ type: 'ensayo' })).length,
      running: v.tasks.taskExecutions.length, events,
    })),
    v.commands.registerCommand('fixture.tasks.direct', async () => {
      await v.tasks.executeTask(direct());
      return true;
    }),
  );
};
