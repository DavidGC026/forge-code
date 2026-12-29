import { taskLimit, taskType, type TaskLabel } from './tasks';
import { terminalLimits } from './terminals';

export const projectTaskOwner = '#proyecto';
export type TaskFile = '.vscode' | '.forge';
export type TaskCommand = {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  shell?: { executable: string; args?: string[] };
};
export type ProjectTask = {
  label: TaskLabel;
  command?: TaskCommand;
  definition?: { type: string; [key: string]: unknown };
  matches: string[];
  defaultBuild: boolean;
  depends: string[];
  sequential: boolean;
  reveal: boolean;
  focus: boolean;
};
export type ProjectCatalog = { tasks: ProjectTask[]; warnings: string[] };

type Data = Record<string, unknown>;
const field = (raw: unknown, limit = 32768): raw is string =>
  typeof raw === 'string' && raw.length <= limit && !raw.includes('\0');
const name = (raw: unknown): raw is string =>
  field(raw, 128) && !!raw && raw.trim() === raw && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw);
const object = (raw: unknown): raw is Data => !!raw && typeof raw === 'object' && !Array.isArray(raw);
function invalid(): never { throw new Error('Tarea no compatible.'); }

function strings(value: unknown, limit: number) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit || !value.every(item => field(item))) invalid();
  return value as string[];
}

function names(value: unknown, limit: number) {
  const list = strings(typeof value === 'string' ? [value] : value, limit);
  if (!list.every(name)) invalid();
  return [...new Set(list)];
}

function command(raw: Data, type: string): TaskCommand {
  if (!field(raw.command) || !raw.command.trim()) invalid();
  const result: TaskCommand = { command: raw.command };
  if (raw.args !== undefined) result.args = strings(raw.args, terminalLimits.args);
  const options = raw.options;
  if (options === undefined) return result;
  if (!object(options)) invalid();
  const { cwd, env, shell } = options;
  if (cwd !== undefined) {
    if (!field(cwd, 4096) || !cwd) invalid();
    result.cwd = cwd;
  }
  if (env !== undefined) {
    if (!object(env) || Object.keys(env).length > terminalLimits.environment) invalid();
    for (const [key, value] of Object.entries(env)) {
      if (!key || !field(key, 256) || key.includes('=') || !field(value)) invalid();
    }
    result.env = env as Record<string, string>;
  }
  if (shell !== undefined) {
    if (type !== 'shell' || !object(shell) || !field(shell.executable, 4096) || !shell.executable ||
        shell.quoting !== undefined) invalid();
    result.shell = { executable: shell.executable,
      args: shell.args === undefined ? undefined : strings(shell.args, 32) };
  }
  return result;
}

function combine(...layers: unknown[]) {
  const raw: Data = {};
  for (const layer of layers) {
    if (layer === undefined) continue;
    if (!object(layer)) invalid();
    for (const [key, value] of Object.entries(layer)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) invalid();
      if (key === 'options' || key === 'presentation') {
        if (!object(value)) invalid();
        const previous = raw[key] as Data | undefined;
        const data = { ...previous, ...value };
        if (object(previous?.env) && object(value.env)) data.env = { ...previous.env, ...value.env };
        raw[key] = data;
      } else raw[key] = value;
    }
  }
  return raw;
}

const reserved = new Set(['label', 'detail', 'group', 'isBackground', 'dependsOn', 'dependsOrder', 'runOptions',
  'presentation', 'problemMatcher', 'options', 'linux', 'osx', 'windows', 'hide', 'identifier']);
function task(raw: Data, folder: TaskFile): ProjectTask {
  const depends = names(raw.dependsOn, 32);
  const type = raw.type ?? (raw.command !== undefined ? 'shell' : depends.length ? 'compound' : undefined);
  if (!name(raw.label) || !taskType(type) || raw.isBackground ||
      ![undefined, 'parallel', 'sequence'].includes(raw.dependsOrder as string)) invalid();
  const group = object(raw.group) ? raw.group.kind : raw.group;
  const presentation = object(raw.presentation) ? raw.presentation : {};
  const result: ProjectTask = {
    label: { name: raw.label, type, source: folder + '/tasks.json',
      group: name(group) ? group : undefined, detail: field(raw.detail, 1024) ? raw.detail : undefined },
    defaultBuild: group === 'build' && object(raw.group) && raw.group.isDefault === true,
    matches: names(raw.problemMatcher, 16),
    depends, sequential: raw.dependsOrder === 'sequence',
    reveal: presentation.reveal !== 'never', focus: presentation.focus === true,
  };
  if (type === 'compound') {
    if (!depends.length || raw.command !== undefined || raw.args !== undefined) invalid();
  } else if (type === 'shell' || type === 'process') {
    result.command = command(raw, type);
  } else {
    const definition = Object.fromEntries(Object.entries(raw).filter(([key]) => !reserved.has(key)));
    if (JSON.stringify(definition).length > 32768) invalid();
    result.definition = { ...definition, type };
  }
  return result;
}

/** Parsing only produces offers. No runOn setting can initiate a launch. */
export function readProjectTasks(input: Data, folder: TaskFile, platform: string): ProjectCatalog {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'osx' : 'linux';
  const where = folder + '/tasks.json';
  const tasks: ProjectTask[] = [], warnings: string[] = [];
  if ((input.version !== undefined && input.version !== '2.0.0') || !Array.isArray(input.tasks) ||
      input.tasks.length > taskLimit.items) return { tasks, warnings: ['Formato o tamaño no admitido en ' + where + '.'] };
  const shared = Object.fromEntries(['options', 'presentation', 'problemMatcher', 'isBackground', 'type', 'command', 'args']
    .filter(key => key in input).map(key => [key, input[key]]));
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  let invalid = 0;
  for (const item of input.tasks) {
    try {
      if (!object(item)) throw new Error();
      if (name(item.label)) {
        if (seen.has(item.label)) duplicates.add(item.label);
        seen.add(item.label);
      }
      const value = task(combine(shared, input[os], item, item[os]), folder);
      if (value.label.name !== item.label) throw new Error();
      tasks.push(value);
    } catch { invalid++; }
  }
  if (invalid || duplicates.size) warnings.push('Hay tareas incompatibles o con nombre repetido en ' + where + '.');
  return { tasks: tasks.filter(item => !duplicates.has(item.label.name)), warnings };
}
