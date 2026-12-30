export type DebugPhase = 'starting' | 'running' | 'paused' | 'stopping';
export type Thread = { id: number; name: string };
export type StackFrame = { id: number; name: string; source?: string; line: number; column: number; location: boolean };
export type DebugValue = { name: string; value: string; type?: string; ref: number };
export type DebugScope = { name: string; ref: number; values: DebugValue[] };
export type DebugPoint = { path: string; line: number; verified?: boolean };
export type DebugInspection = {
  threads: Thread[]; thread?: number; frames: StackFrame[]; frame?: number; scopes: DebugScope[];
};
export type DebugState = DebugInspection & {
  phase: DebugPhase; reason?: string; sequence: number;
  canStepBack: boolean; canRestart: boolean;
};
export type DebugStep = 'pause' | 'continue' | 'next' | 'stepIn' | 'stepOut' | 'stepBack' | 'restart' | 'stop';
export type DebugControl = { action: DebugStep }
  | { action: 'thread' | 'frame' | 'location' | 'variables'; id: number }
  | { action: 'evaluate'; expression: string };

export const debugLimits = { sessions: 8, output: 128 * 1024, threads: 64, frames: 64, scopes: 12, values: 120, points: 256 };

export function debugText(value: unknown, limit = 256) {
  return typeof value === 'string' ? value.slice(0, limit).replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() : '';
}
export function debugNumber(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) < 0x80000000;
}
export function debugLine(value: unknown) { return debugNumber(value) && value > 0 ? value : 1; }
export const emptyInspection = (): DebugInspection => ({ threads: [], frames: [], scopes: [] });
export function readValues(data: unknown): DebugValue[] {
  if (!Array.isArray(data)) return [];
  return data.slice(0, debugLimits.values).map(row => ({
    name: debugText(row?.name), value: debugText(row?.value, 1024), type: debugText(row?.type),
    ref: debugNumber(row?.ref) ? row.ref : 0,
  }));
}

export function readDebugState(input: DebugState): DebugState | null {
  if (!debugNumber(input?.sequence) || !['starting', 'running', 'paused', 'stopping'].includes(input.phase) ||
    !Array.isArray(input.threads) || !Array.isArray(input.frames) || !Array.isArray(input.scopes)) return null;
  const threads = input.threads.slice(0, debugLimits.threads).filter(entry => debugNumber(entry?.id))
    .map(entry => ({ id: entry.id, name: debugText(entry.name) }));
  const frames = input.frames.slice(0, debugLimits.frames).filter(entry => debugNumber(entry?.id))
    .map(entry => ({ id: entry.id, name: debugText(entry.name), line: debugLine(entry.line),
      column: debugLine(entry.column), location: !!entry.location, source: debugText(entry.source) }));
  const scopes = input.scopes.slice(0, debugLimits.scopes).map(scope => ({
    ref: debugNumber(scope?.ref) ? scope.ref : 0, name: debugText(scope?.name),
    values: readValues(scope?.values),
  }));
  return {
    phase: input.phase, reason: debugText(input.reason), sequence: input.sequence, threads,
    thread: threads.find(item => item.id === input.thread)?.id,
    frames, frame: frames.find(item => item.id === input.frame)?.id, scopes,
    canStepBack: input.canStepBack === true, canRestart: input.canRestart === true,
  };
}
