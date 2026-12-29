import path from 'path';
import { shellInvocation } from '../extensions/infrastructure/task-shell';
import { CustomExecution, ProcessExecution, ShellExecution, type Argument, type Task } from './vscode-api/task-types';
import type { TerminalOptions } from './terminals';

function variable(value: string, workspace: string) {
  return value.replace(/\$\{(workspaceFolder|workspaceRoot|workspaceFolderBasename)\}/g,
    (_, key) => key === 'workspaceFolderBasename' ? path.basename(workspace) : workspace);
}

export async function taskLaunch(task: Task, workspace: string): Promise<TerminalOptions> {
  const execution = task.execution;
  const name = task.source + ' · ' + task.name;
  if (execution instanceof CustomExecution) return { name, pty: await execution.callback(task.definition) };
  if (!(execution instanceof ProcessExecution || execution instanceof ShellExecution))
    throw new Error('La tarea no tiene una ejecución compatible.');
  const expand = (value: string) => variable(value, workspace);
  const options = execution.options;
  const cwd = options?.cwd && expand(options.cwd);
  const env = options?.env && Object.fromEntries(Object.entries(options.env).map(([key, raw]) => [key, expand(raw)]));
  if (execution instanceof ProcessExecution)
    return { name, cwd, env, shellPath: expand(execution.process), shellArgs: execution.args.map(expand) };

  const argument = (item: Argument) => typeof item === 'string' ? expand(item) : { ...item, value: expand(item.value) };
  const launch = shellInvocation({
    commandLine: execution.commandLine === undefined ? undefined : expand(execution.commandLine),
    command: argument(execution.command), args: execution.args.map(argument),
    executable: execution.options?.executable, shellArgs: execution.options?.shellArgs?.map(expand),
  });
  return { name, cwd, env, ...launch };
}
