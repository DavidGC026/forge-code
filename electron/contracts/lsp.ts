export interface LspPosition {
  line: number; // 0-based
  character: number; // 0-based
}
export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}
export interface LspDiagnostic {
  range: LspRange;
  severity?: 1 | 2 | 3 | 4; // 1=Error, 2=Warning, 3=Info, 4=Hint
  code?: string | number;
  source?: string;
  message: string;
  tags?: number[];
}
export interface LspPublishDiagnosticsParams {
  uri: string;
  version?: number;
  diagnostics: LspDiagnostic[];
}


export function isLspObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0x7fffffff;
}

function isPosition(value: unknown): value is LspPosition {
  return isLspObject(value) && isIndex(value.line) && isIndex(value.character);
}

export function validRange(value: unknown): value is LspRange {
  if (!isLspObject(value) || !isPosition(value.start) || !isPosition(value.end)) return false;
  const { start, end } = value;
  return start.line < end.line || (start.line === end.line && start.character <= end.character);
}

/** Only the native TypeScript server uses this channel. Other URI schemes
 * belong to extension providers and have their own diagnostic collections. */
export function nativeFilePath(uri: unknown): string | undefined {
  if (typeof uri !== 'string' || uri.length > 32768 || !/^file:\/\/\//i.test(uri)) return;
  try {
    const parsed = new URL(uri);
    if (parsed.host || parsed.search || parsed.hash || /%2f/i.test(parsed.pathname)) return;
    const path = decodeURIComponent(parsed.pathname);
    if (path.includes('\0')) return;
    return /^\/[a-z]:\//i.test(path) ? path.slice(1) : path;
  } catch {
    return;
  }
}

export function readDiagnostics(value: unknown): LspPublishDiagnosticsParams | undefined {
  if (!isLspObject(value) || typeof value.uri !== 'string' || !nativeFilePath(value.uri)
    || !Array.isArray(value.diagnostics) || (value.version !== undefined && !isIndex(value.version))) return;
  const diagnostics: LspDiagnostic[] = [];
  let remaining = 2_000_000;
  for (const raw of value.diagnostics.slice(0, 10_000)) {
    if (!isLspObject(raw) || !validRange(raw.range) || typeof raw.message !== 'string') continue;
    const { range, severity, code, source, tags } = raw;
    const message = raw.message.slice(0, Math.min(remaining, 65536));
    const diagnostic: LspDiagnostic = { range, message };
    if (severity === 1 || severity === 2 || severity === 3 || severity === 4) diagnostic.severity = severity;
    if (typeof code === 'string') diagnostic.code = code.slice(0, 256);
    if (typeof code === 'number' && Number.isSafeInteger(code)) diagnostic.code = code;
    if (typeof source === 'string') diagnostic.source = source.slice(0, 256);
    if (Array.isArray(tags)) diagnostic.tags = tags.slice(0, 2).filter(t => t === 1 || t === 2);
    diagnostics.push(diagnostic);
    remaining -= message.length;
    if (!remaining) break;
  }
  return { uri: value.uri, version: value.version, diagnostics };
}

/** Convert an absolute filesystem path to a file:// URI.
 *
 *  Handles Windows drive letters (C:\foo → file:///C:/foo) and forward
 *  slashes consistently. Each segment is URI-encoded so spaces and unicode
 *  characters survive the round-trip.
 */
export function pathToFileUri(p: string): string {
  if (!p) return '';
  let s = p.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(s)) {
    s = '/' + s;
  }
  return (
    'file://' +
    s
      .split('/')
      .map((seg) => encodeURIComponent(seg).replace(/%3A/g, ':'))
      .join('/')
  );
}
