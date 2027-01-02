import type { Span } from './diagnostics';
import { debugLimits, debugText, type DebugPoint, type DebugControl, type DebugState, type DebugValue } from './debug-session';

export const debugType = (value: unknown): value is string => typeof value === 'string' && /^[\w.-]{1,128}$/.test(value);
export type Configuration = { type: string; name: string; request: 'launch' | 'attach'; [key: string]: unknown };
export type DebuggerContribution = {
  type: string; label: string; languages: string[];
  program?: string; runtime?: string; runtimeArgs?: string[]; args?: string[];
  initialConfigurations?: Configuration[];
};

export function readConfigurations(raw: unknown, type: string) {
  const items: Configuration[] = [];
  if (Array.isArray(raw)) for (const input of raw.slice(0, 64)) {
    const name = debugText(input?.name);
    if (!name || input?.type !== type || (input.request !== 'launch' && input.request !== 'attach')) continue;
    try {
      const text = JSON.stringify(input);
      if (text.length < 65536) items.push({ ...JSON.parse(text), name });
    } catch { /* A provider may return a configuration with cyclic data. */ }
  }
  return items;
}

function strings(value: unknown, max: number) {
  return Array.isArray(value) && value.length <= max && value.every(item => typeof item === 'string' && item.length <= 1024)
    ? value.slice() as string[] : undefined;
}

export function readDebuggers(raw: unknown, os?: string) {
  const list: DebuggerContribution[] = [];
  if (Array.isArray(raw)) for (const item of raw.slice(0, 32)) {
    if (!debugType(item?.type) || list.some(value => value.type === item.type)) continue;
    const type = item.type;
    const entry: DebuggerContribution = { type, label: debugText(item.label) || type, languages: strings(item.languages, 64) ?? [] };
    const platform = os === 'win32' ? 'windows' : os === 'darwin' ? 'osx' : 'linux';
    const options = { ...item, ...item[platform] };
    for (const key of ['program', 'runtime'] as const) {
      const value = options[key];
      if (typeof value === 'string' && value.length <= 4096 && !value.includes('\0')) entry[key] = value;
    }
    for (const key of ['runtimeArgs', 'args'] as const) {
      const value = strings(options[key], 128);
      if (value) entry[key] = value;
    }
    if (item.initialConfigurations) entry.initialConfigurations = readConfigurations(item.initialConfigurations, type);
    list.push(entry);
  }
  return list;
}

export const debugTaskLimit = 120_000;
export function debugTaskName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && value.trim() === value &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}

export type Compound = { name: string; members: string[]; stopAll: boolean; before?: string };
/** An entry with an unsupported shape is dropped as a whole. Starting only
 * part of it would hide the mistake. */
export function readCompounds(raw: unknown) {
  const items: Compound[] = [];
  if (Array.isArray(raw)) for (const input of raw.slice(0, 32)) {
    const name = debugText(input?.name);
    const list: unknown = input?.configurations;
    if (!name || items.some(item => item.name === name) || !Array.isArray(list) ||
        !list.length || list.length > debugLimits.sessions) continue;
    const members = list.map(item => debugText(typeof item === 'string' ? item : item?.name));
    const before = input.preLaunchTask;
    if (members.some(member => !member) || new Set(members).size !== members.length ||
        (before !== undefined && !debugTaskName(before))) continue;
    items.push({ name, members, stopAll: input.stopAll === true, ...(before && { before }) });
  }
  return items;
}

export type DebugTask = { name: string; phase: 'before' | 'after' };
export type DebugOffer = { name: string; type: string; ticket: number; from: 'project' | 'provider' | 'extension' };
/** A compound has no owner or type. It refers to choices of any extension. */
export type DebugChoice = Omit<DebugOffer, 'ticket' | 'from'> & {
  key: number; owner: string; from: DebugOffer['from'] | 'compound'; members?: string[];
};
export type DebugGroup = { name: string; stopAll: boolean };
export type ActiveDebug = DebugState & { task?: DebugTask; key: number; name: string; type: string; owner: string };
export type DebugSummary = Pick<ActiveDebug, 'key' | 'type' | 'name' | 'owner' | 'phase'> & { depth: number; group?: DebugGroup };
export type DebugSnapshot = {
  revision: number; available: boolean; loading: boolean; choices: DebugChoice[];
  points: DebugPoint[]; sessions: DebugSummary[]; session?: ActiveDebug; error?: string; output: string;
  preparing?: { key: number; name: string; task: string };
};
export type DebugRequest =
  | { action: 'refresh' | 'removeAll' }
  | { action: 'clear'; session?: number }
  | { action: 'select'; session: number }
  | { action: 'launch' | 'cancel'; key: number }
  | { action: 'toggle'; path: string; line: number }
  | ({ session: number } & DebugControl);
export type HostDebugRequest =
  | { action: 'list' }
  | { action: 'launch'; ticket: number; group?: number }
  | { action: 'clear'; session: number }
  | { action: 'select'; session: number }
  | { action: 'points'; session: number; points: DebugPoint[] }
  | ({ session: number } & DebugControl);
export type DebugUpdate =
  | { kind: 'providers'; available: boolean }
  | { kind: 'cancel'; session: number }
  | { kind: 'reserve'; session: number; name: string; type: string; before?: string; after?: string;
      parent?: number; merged?: boolean; group?: number }
  | { kind: 'state'; session: number; state: DebugState; verified: DebugPoint[]; output: string }
  | { kind: 'end'; session: number; output: string; error?: string; started?: boolean };
export type DebugResponse = boolean | DebugValue[] | (Span & { path: string });
export type DebugApi = {
  snapshot(): Promise<DebugSnapshot>;
  onChange(callback: (snapshot: DebugSnapshot) => void): { dispose(): void };
  request(query: DebugRequest): Promise<DebugResponse>;
};
