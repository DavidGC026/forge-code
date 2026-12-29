export const TerminalExitReason = Object.freeze({ Unknown: 0, Shutdown: 1, Process: 2, User: 3, Extension: 4 });
export const TerminalLocation = Object.freeze({ Panel: 1, Editor: 2 });
export const terminalLimits = { perOwner: 24, total: 96, text: 128 * 1024, name: 120, args: 512, environment: 512 };
export type TerminalLaunch = {
  name: string; virtual: boolean; initialShow?: boolean; shellPath?: string; shellArgs?: string[]; cwd?: string;
  env?: Record<string, string | null>; strictEnv?: boolean; message?: string;
};
export type TerminalAction = { handle: number } & (
  | { action: 'create'; options: TerminalLaunch; taskRun?: number }
  | { action: 'send' | 'write'; text: string }
  | { action: 'rename'; name: string }
  | { action: 'show'; preserveFocus: boolean }
  | { action: 'hide' | 'dispose' }
  | { action: 'end'; code?: number }
);
export type TerminalStarted = { pid?: number; id: string };
export type TerminalEvent = { handle: number } & (
  | { kind: 'active'; active: boolean }
  | { kind: 'interact' }
  | { kind: 'input'; text: string }
  | { kind: 'dimensions'; rows: number; columns: number }
  | { kind: 'exit'; code?: number; reason: number }
);
export type TerminalPresentation = { kind: 'reset' } | { id: string; owner: string } & (
  | { kind: 'add'; name: string; virtual: boolean }
  | { kind: 'show'; preserveFocus: boolean }
  | { kind: 'hide' | 'remove' }
  | { kind: 'rename'; name: string }
);

export function terminalName(value: unknown) {
  return typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, terminalLimits.name) : '';
}

function argument(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32768 && !value.includes('\0');
}

/** Validate on both sides. Only native options are passed to the process.
 * Shell arguments stay separate, even for paths with spaces or quotes. */
export function readLaunch(raw: TerminalLaunch): TerminalLaunch | null {
  const name = terminalName(raw?.name);
  const virtual = raw?.virtual;
  if (!name || typeof virtual !== 'boolean') return null;
  const initialShow = typeof raw.initialShow === 'boolean' ? raw.initialShow : undefined;
  if (virtual) return { name, virtual, initialShow };
  const { shellPath, cwd, message, shellArgs } = raw;
  if ((shellPath !== undefined && (!argument(shellPath) || !shellPath)) ||
      (cwd !== undefined && (!argument(cwd) || !cwd)) ||
      (message !== undefined && !argument(message)) ||
      (shellArgs !== undefined && (!Array.isArray(shellArgs) || shellArgs.length > terminalLimits.args ||
        !shellArgs.every(argument) || shellArgs.join('').length > terminalLimits.text))) return null;
  const env: Record<string, string | null> = Object.create(null);
  if (raw.env !== undefined) {
    if (!raw.env || typeof raw.env !== 'object' || Array.isArray(raw.env)) return null;
    const entries = Object.entries(raw.env);
    if (entries.length > terminalLimits.environment) return null;
    let length = 0;
    for (const [key, value] of entries) {
      if (!key || key.includes('=') || key.includes('\0') || key.length > 256 ||
          (value !== null && !argument(value))) return null;
      length += key.length + (value?.length ?? 0);
      if (length > terminalLimits.text) return null;
      env[key] = value;
    }
  }
  return { name, virtual, initialShow, shellPath, shellArgs, cwd, message, strictEnv: raw.strictEnv === true, env };
}
