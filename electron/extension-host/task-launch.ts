import path from 'path';
import { CustomExecution, ProcessExecution, ShellExecution, ShellQuoting, type Argument, type Task } from './vscode-api/task-types';
import type { TerminalOptions } from './terminals';

function variable(value: string, workspace: string) {
  return value.replace(/\$\{(workspaceFolder|workspaceRoot|workspaceFolderBasename)\}/g,
    (_, key) => key === 'workspaceFolderBasename' ? path.basename(workspace) : workspace);
}

function quote(argument: Argument, workspace: string, shell: 'sh' | 'powershell' | 'cmd') {
  const text = variable(typeof argument === 'string' ? argument : argument.value, workspace);
  const quoting = typeof argument === 'string' ? ShellQuoting.Strong : argument.quoting;
  if (shell === 'powershell') return "'" + text.replace(/'/g, "''") + "'";
  if (shell === 'cmd') {
    if (/["%\r\n!]/.test(text)) throw new Error('Argumento incompatible con cmd. Usa ProcessExecution.');
    return '"' + text + '"';
  }
  if (quoting === ShellQuoting.Escape && text && !/[\r\n]/.test(text))
    return text.replace(/[^a-zA-Z0-9_@%+=:,./-]/g, char => '\\' + char);
  if (quoting === ShellQuoting.Weak)
    return '"' + text.replace(/["\\]/g, char => '\\' + char) + '"';
  return "'" + text.replace(/'/g, "'\\''") + "'";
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

  const shellPath = execution.options?.executable || (process.platform === 'win32' ? 'powershell.exe' : '/bin/sh');
  const kind = /^(pwsh|powershell)(\.exe)?$/i.test(path.basename(shellPath)) ? 'powershell'
    : /^cmd(\.exe)?$/i.test(path.basename(shellPath)) ? 'cmd' : 'sh';
  const args = execution.options?.shellArgs ?? (kind === 'powershell' ? ['-NoProfile', '-Command']
    : kind === 'cmd' ? ['/d', '/s', '/c'] : ['-c']);
  const command = execution.commandLine !== undefined ? expand(execution.commandLine)
    : (kind === 'powershell' ? '& ' : '') + [execution.command, ...execution.args].map(arg => quote(arg, workspace, kind)).join(' ');
  return { name, cwd, env, shellPath, shellArgs: [...args.map(expand), command] };
}
