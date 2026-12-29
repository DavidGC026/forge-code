import type * as MonacoNS from 'monaco-editor';
import { isLspObject, nativeFilePath, validRange, type LspRange } from '../../electron/contracts/lsp.ts';
import type { LspDiagnostic } from '../types';

type Monaco = typeof MonacoNS;

export interface OutlineSymbol {
  name: string;
  kind: number;
  startLine: number;
  startColumn: number;
  endLine: number;
  depth: number;
  selectionEndLine?: number;
  selectionEndColumn?: number;
}

function convertSeverity(
  monaco: Monaco,
  severity?: number
): MonacoNS.MarkerSeverity {
  // LSP: 1=Error, 2=Warning, 3=Info, 4=Hint
  switch (severity) {
    case 1:
      return monaco.MarkerSeverity.Error;
    case 2:
      return monaco.MarkerSeverity.Warning;
    case 3:
      return monaco.MarkerSeverity.Info;
    case 4:
      return monaco.MarkerSeverity.Hint;
    default:
      return monaco.MarkerSeverity.Error;
  }
}

export function diagnosticsToMarkers(
  monaco: Monaco,
  diags: LspDiagnostic[]
): MonacoNS.editor.IMarkerData[] {
  return diags.map((d) => ({
    severity: convertSeverity(monaco, d.severity),
    ...(d.tags && { tags: d.tags.map(tag => tag === 1 ? monaco.MarkerTag.Unnecessary : monaco.MarkerTag.Deprecated) }),
    startLineNumber: (d.range?.start?.line ?? 0) + 1,
    startColumn: (d.range?.start?.character ?? 0) + 1,
    endLineNumber: (d.range?.end?.line ?? 0) + 1,
    endColumn: (d.range?.end?.character ?? 0) + 1,
    message: d.message || '',
    source: d.source || 'typescript',
    code:
      typeof d.code === 'number' || typeof d.code === 'string'
        ? String(d.code)
        : undefined,
  }));
}

// LSP CompletionItemKind → Monaco CompletionItemKind
export function convertCompletionKind(
  monaco: Monaco,
  kind?: number
): MonacoNS.languages.CompletionItemKind {
  const K = monaco.languages.CompletionItemKind;
  switch (kind) {
    case 1: return K.Text;
    case 2: return K.Method;
    case 3: return K.Function;
    case 4: return K.Constructor;
    case 5: return K.Field;
    case 6: return K.Variable;
    case 7: return K.Class;
    case 8: return K.Interface;
    case 9: return K.Module;
    case 10: return K.Property;
    case 11: return K.Unit;
    case 12: return K.Value;
    case 13: return K.Enum;
    case 14: return K.Keyword;
    case 15: return K.Snippet;
    case 16: return K.Color;
    case 17: return K.File;
    case 18: return K.Reference;
    case 19: return K.Folder;
    case 20: return K.EnumMember;
    case 21: return K.Constant;
    case 22: return K.Struct;
    case 23: return K.Event;
    case 24: return K.Operator;
    case 25: return K.TypeParameter;
    default: return K.Text;
  }
}


export function monacoRange(range: LspRange): MonacoNS.IRange {
  return {
    startLineNumber: range.start.line + 1, startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1, endColumn: range.end.character + 1,
  };
}

export function readSymbols(response: unknown, uri: string): OutlineSymbol[] {
  const path = nativeFilePath(uri);
  if (!path || !Array.isArray(response)) return [];
  const out: OutlineSymbol[] = [];
  let remaining = 10_000;
  const visit = (list: unknown[], depth: number) => {
    if (depth > 32) return;
    for (const raw of list) {
      if (remaining-- <= 0 || out.length >= 3000) return;
      if (!isLspObject(raw) || typeof raw.name !== 'string' || !raw.name.trim()) continue;
      const flat = isLspObject(raw.location) ? raw.location : undefined;
      if (flat && nativeFilePath(flat.uri) !== path) continue;
      const range = flat ? flat.range : raw.range;
      if (!validRange(range)) continue;
      const pick = validRange(raw.selectionRange) && validRange({ start: range.start, end: raw.selectionRange.start })
        && validRange({ start: raw.selectionRange.end, end: range.end }) ? raw.selectionRange : undefined;
      const start = pick?.start ?? range.start;
      out.push({
        name: raw.name.slice(0, 2048),
        kind: typeof raw.kind === 'number' && Number.isSafeInteger(raw.kind) ? raw.kind : 0,
        startLine: start.line + 1, startColumn: start.character + 1,
        endLine: range.end.line + 1, depth,
        ...(pick && { selectionEndLine: pick.end.line + 1, selectionEndColumn: pick.end.character + 1 }),
      });
      if (!flat && Array.isArray(raw.children)) visit(raw.children, depth + 1);
    }
  };
  visit(response, 0);
  return out;
}

function codeBlock(text: string, language: string): string {
  const tick = String.fromCharCode(96);
  const fence = tick.repeat(Math.max(3, ...(text.match(/\x60+/g) ?? []).map(match => match.length + 1)));
  return fence + language + '\n' + text + '\n' + fence;
}

function markup(input: unknown): MonacoNS.IMarkdownString | undefined {
  let value: string;
  if (typeof input === 'string') value = input.slice(0, 65536);
  else if (isLspObject(input) && typeof input.value === 'string') {
    value = input.value.slice(0, 65536);
    if (typeof input.language === 'string' && /^[\w.+#-]{1,64}$/.test(input.language)) {
      value = codeBlock(value, input.language);
    } else if (input.kind === 'plaintext') {
      value = value.replace(/[\\\x60~*_{}\[\]()<>#+\-.!|]/g, '\\$&');
    } else if (input.kind !== 'markdown') return;
  } else return;
  if (value) return { value, isTrusted: false, supportHtml: false };
}

export function documentation(input: unknown): string | MonacoNS.IMarkdownString | undefined {
  if (typeof input === 'string') return input.slice(0, 65536);
  if (isLspObject(input) && input.kind === 'plaintext' && typeof input.value === 'string') return input.value.slice(0, 65536);
  return markup(input);
}

export function convertHover(raw: unknown): MonacoNS.languages.Hover | undefined {
  if (!isLspObject(raw)) return;
  const list = Array.isArray(raw.contents) ? raw.contents.slice(0, 32) : [raw.contents];
  const contents = list.map(markup).filter((item): item is MonacoNS.IMarkdownString => !!item);
  if (contents.length) return { contents, ...(validRange(raw.range) && { range: monacoRange(raw.range) }) };
}
