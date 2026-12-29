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

export const debugLimits = { output: 128 * 1024, threads: 64, frames: 64, scopes: 12, values: 120, points: 256 };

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
