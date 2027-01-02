import type { EditorChoice, EditorMode, EditorPresentation, OpenWith } from './custom-editors';

export const viewScheme = 'forge-view';
export const viewLimits = {
  total: 24, perOwner: 8, retained: 3, html: 2 * 1024 * 1024, message: 512 * 1024,
  state: 128 * 1024, file: 8 * 1024 * 1024, roots: 32, queue: 32, pending: 1024 * 1024,
};
export const viewToken = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
export const viewType = (value: unknown): value is string => typeof value === 'string' && /^[\w.:-]{1,192}$/.test(value);
export const viewTitle = (value: unknown) => typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 192) : '';
export const viewOrigin = (token: string) => viewScheme + '://v' + token;

export type WebOptions = {
  scripts: boolean; forms: boolean; retain: boolean; roots?: string[]; commands: string[];
};
export type WebBounds = { x: number; y: number; width: number; height: number };
export type WebDetails = { description?: string; badge?: { value: number; tooltip: string } };
export type WebPanel = WebDetails & {
  sidebar?: boolean; editor?: EditorPresentation;
  key: number; title: string; type: string; owner: string; reveal: number;
  /** `vscode.ViewColumn` asked for by the last reveal. */
  column?: number;
  preserve: boolean; error?: string; loading: boolean;
};
export type WebSnapshot = { revision: number; panels: WebPanel[] };
export type WebRequest =
  | { key: number; action: 'layout'; bounds?: WebBounds; covered?: boolean }
  /** Where the editor area shows it, and whether that group has the focus. */
  | { key: number; action: 'state'; active: boolean; column: number }
  | { key: number; action: 'close' | 'retry' | 'focus' };
export type WebSignal = 'save' | 'close' | 'focus';
export type WebApi = {
  snapshot(): Promise<WebSnapshot>;
  onChange(callback: (snapshot: WebSnapshot) => void): { dispose(): void };
  choices(file: string): Promise<EditorChoice[]>;
  open(owner: string, selection: OpenWith): Promise<boolean>;
  onShortcut(callback: (key: number, action: WebSignal) => void): { dispose(): void };
  resolve(owner: string, type: string): Promise<boolean>;
  request(query: WebRequest): Promise<boolean>;
};
export type WebUpdate = { token: string } & (
  | { kind: 'create'; mode?: EditorMode; nonce: string; resolved?: boolean; type: string; title: string; options: WebOptions; preserve: boolean; column?: number }
  | { kind: 'content'; html: string; options: WebOptions }
  | { kind: 'details'; details: WebDetails }
  | { kind: 'title'; title: string }
  | { kind: 'show'; preserve: boolean; column?: number }
  | { kind: 'post'; message: string }
  | { kind: 'dispose' }
);
export type WebResolution = {
  kind: 'resolve'; role: 'sidebar' | 'panel' | 'custom'; file?: string; preserve?: boolean; token: string; type: string; title: string; state?: string;
};
export type WebEvent = WebResolution | { token: string } & (
  | { kind: 'visibility'; visible: boolean; active: boolean; column?: number }
  | { kind: 'message'; message: string }
  | { kind: 'command'; command: string; args: unknown[] }
  | { kind: 'dispose' }
);

export function readWebOptions(raw: WebOptions): WebOptions | undefined {
  if (!raw || typeof raw.scripts !== 'boolean' || typeof raw.forms !== 'boolean' || typeof raw.retain !== 'boolean' ||
      !Array.isArray(raw.commands) || raw.commands.length > 64 || !raw.commands.every(viewType)) return;
  const roots = raw.roots;
  if (roots !== undefined && (!Array.isArray(roots) || roots.length > viewLimits.roots ||
    !roots.every(root => typeof root === 'string' && !!root && root.length <= 4096 && !root.includes('\0')))) return;
  return { scripts: raw.scripts, forms: raw.forms, retain: raw.retain, commands: raw.commands.slice(), roots: roots?.slice() };
}

export function webJSON(text: unknown, max: number = viewLimits.message): text is string {
  if (typeof text !== 'string' || !text || text.length > max) return false;
  try { JSON.parse(text); return true; } catch { return false; }
}

export function readBounds(bounds: WebBounds, width: number, height: number) {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger)) return;
  const { x, y } = bounds;
  const w = Math.min(width - x, bounds.width);
  const h = Math.min(height - y, bounds.height);
  if (x < 0 || y < 0 || w < 12 || h < 12) return;
  return { x, y, width: w, height: h };
}
