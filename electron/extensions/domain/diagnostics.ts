import type { TextEditPayload } from './text-edits';

export type Span = Omit<TextEditPayload, 'newText'>;
export type DiagnosticItem = Span & {
  message: string;
  severity: 0 | 1 | 2 | 3;
  code?: string;
  source?: string;
  tags?: number[];
};

export type DiagnosticUpdate = {
  uri: string;
  version: number | null;
  items: DiagnosticItem[];
};
export type DiagnosticGroup = DiagnosticUpdate & { owner: string };
export type DiagnosticsSnapshot = { revision: number; groups: DiagnosticGroup[] };
export interface DiagnosticsApi {
  snapshot(): Promise<DiagnosticsSnapshot>;
  onChange(fn: (snapshot: DiagnosticsSnapshot) => void): { dispose(): void };
}

export function validSpan(input: unknown): input is Span {
  const s = input as Span | undefined;
  return !!s && [s.startLine, s.startCharacter, s.endLine, s.endCharacter]
    .every(n => Number.isSafeInteger(n) && n >= 0 && n < 0x7fffffff) &&
    (s.startLine < s.endLine || (s.startLine === s.endLine && s.startCharacter <= s.endCharacter));
}

export const DIAGNOSTICS_PER_FILE = 1_000;

export function sanitizeDiagnostic(item: unknown): DiagnosticItem | null {
  if (!validSpan(item)) return null;
  const { startLine, startCharacter, endLine, endCharacter, message, severity, code, source, tags } = item as DiagnosticItem;
  if (typeof message !== 'string' || !message || ![0, 1, 2, 3].includes(severity)) return null;
  return {
    startLine, startCharacter, endLine, endCharacter, severity, message: message.slice(0, 4096),
    ...(typeof code === 'string' && { code: code.slice(0, 200) }),
    ...(typeof source === 'string' && { source: source.slice(0, 200) }),
    ...(Array.isArray(tags) && { tags: tags.filter(tag => tag === 1 || tag === 2).slice(0, 2) }),
  };
}
