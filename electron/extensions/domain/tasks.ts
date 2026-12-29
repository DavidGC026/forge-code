export const ShellQuoting = Object.freeze({ Escape: 1, Strong: 2, Weak: 3 });
export type Argument = string | { value: string; quoting: number };

export const taskLimit = { providers: 64, items: 256, running: 24, history: 24 };
export const taskType = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w.-]{1,128}$/.test(value);

export type TaskDeclaration = { type: string; required?: string[] };
export function readTaskDefinitions(raw: unknown) {
  const types = new Map<string, TaskDeclaration>();
  if (Array.isArray(raw)) for (const item of raw.slice(0, taskLimit.providers)) {
    if (!taskType(item?.type) || types.has(item.type)) continue;
    const required = Array.isArray(item.required) ? item.required.filter(taskType).slice(0, 32) : undefined;
    types.set(item.type, { type: item.type, ...(required && { required }) });
  }
  return [...types.values()];
}

export type TaskLabel = { name: string; source: string; type: string; group?: string; detail?: string };
export type TaskCard = TaskLabel & { key: number; owner: string };
export type TaskStatus = 'starting' | 'running' | 'success' | 'failed' | 'cancelled';
export type TaskRun = TaskCard & {
  status: TaskStatus; code?: number; problems?: number; started: number; ended?: number;
};
export type TaskSnapshot = { revision: number; generation?: number; available: boolean; loading: boolean; tasks: TaskCard[]; runs: TaskRun[]; error?: string };
export type TaskRequest = { action: 'refresh' } | { action: 'run' | 'stop'; key: number };
export type TaskApi = {
  snapshot(): Promise<TaskSnapshot>;
  onChange(callback: (snapshot: TaskSnapshot) => void): { dispose(): void };
  request(query: TaskRequest): Promise<boolean>;
};
export type ConfiguredTask = {
  definition: { type: string; [key: string]: unknown };
  label: TaskLabel; matches: string[]; reveal: boolean; focus: boolean;
};
export type HostTaskRequest =
  | { action: 'configured'; registration: number; projectRun: number; task: ConfiguredTask }
  | { action: 'list'; type: string; registration: number }
  | { action: 'run'; ticket: number; registration: number }
  | { action: 'stop'; run: number };
export type TaskOffer = TaskLabel & { ticket: number };
export type TaskUpdate =
  | { kind: 'register' | 'remove'; type: string; registration: number }
  | { kind: 'start'; run: number; projectRun?: number; label: TaskLabel; matchers: string[] }
  | { kind: 'running'; run: number }
  | { kind: 'end'; run: number; code?: number; cancelled?: boolean; failed?: boolean };

function text(value: unknown, limit = 128) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, limit).trim() : '';
}
export function taskLabel(raw: TaskLabel): TaskLabel | null {
  if (!taskType(raw?.type)) return null;
  const name = text(raw.name);
  const source = text(raw.source);
  if (!name || !source) return null;
  return { type: raw.type, name, source, group: text(raw.group), detail: text(raw.detail, 1024) };
}
