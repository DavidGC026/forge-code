import path from 'node:path';
import { inside } from '../application/execution-target';
import type { ProjectTask } from '../domain/project-tasks';
import { readLaunch, type TerminalLaunch } from '../domain/terminals';
import { shellInvocation } from './task-shell';

export function projectLaunch(task: ProjectTask, root: string, active?: string | null): TerminalLaunch {
  const file = active && path.isAbsolute(active) && inside(root, active) ? active : undefined;
  const variables: Record<string, string | undefined> = {
    workspaceFolder: root, workspaceRoot: root, workspaceFolderBasename: path.basename(root),
    cwd: root, pathSeparator: path.sep, '/': path.sep, file,
    fileDirname: file && path.dirname(file), fileExtname: file && path.extname(file),
    fileBasename: file && path.basename(file), fileBasenameNoExtension: file && path.parse(file).name,
    relativeFile: file && path.relative(root, file), relativeFileDirname: file && path.relative(root, path.dirname(file)),
  };
  const expand = (value: string) => value.replace(/\$\{([^}]+)\}/g, (_, key) => {
    if (!Object.prototype.hasOwnProperty.call(variables, key)) throw new Error('La tarea usa una variable no admitida.');
    if (variables[key] === undefined) throw new Error('Abre un archivo del proyecto para ejecutar la tarea.');
    return variables[key]!;
  });
  const item = task.command;
  if (!item) throw new Error('Falta el comando de la tarea.');
  const shell = task.label.type === 'shell';
  const args = item.args?.map(expand) ?? [];
  // Never splice a workspace name or active file into raw shell syntax.
  // Explicit argument arrays and single executable paths are quoted.
  const raw = shell && !args.length && !item.command.includes('${');
  if (shell && !args.length && !raw && /[\s`;&|<>$()'"\\]/.test(item.command.replace(/\$\{[^}]+\}/g, '')))
    throw new Error('Coloca las variables del comando en la lista de argumentos.');
  const command = raw ? item.command : expand(item.command);
  const executable = shell
    ? shellInvocation({
      command, args, commandLine: raw ? command : undefined, executable: item.shell && expand(item.shell.executable),
      shellArgs: item.shell?.args?.map(expand),
    })
    : { shellPath: command, shellArgs: args };
  const launch = readLaunch({
    ...executable, name: 'Proyecto · ' + task.label.name, virtual: false,
    cwd: item.cwd && expand(item.cwd),
    env: item.env && Object.fromEntries(Object.entries(item.env).map(([name, value]) => [name, expand(value)])),
    initialShow: task.reveal ? !task.focus : undefined,
  });
  if (!launch) throw new Error('No se pudo preparar la terminal de la tarea.');
  return launch;
}
