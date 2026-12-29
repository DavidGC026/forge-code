import { validSpan, type Span } from '../../extensions/domain/diagnostics';
import type { ProviderKind, ProviderOutput, Suggestion } from '../../extensions/domain/providers';
import type { Range } from './primitives';
import { serializeEdit, type TextEdit } from './workspace-edit';
import { MarkdownString, type CompletionItem, type CompletionList, type Hover, type SignatureHelp } from './language-types';

export function span(range?: Range): Span | undefined {
  if (!range?.start || !range.end) return;
  const value = { startLine: range.start.line, startCharacter: range.start.character,
    endLine: range.end.line, endCharacter: range.end.character };
  return validSpan(value) ? value : undefined;
}
function text(value: unknown, length = 2048) {
  return typeof value === 'string' ? value.slice(0, length) : undefined;
}

export function markdown(value: unknown): string | undefined {
  const body = value as { value?: string; language?: string } | null;
  if (typeof body?.language === 'string' && typeof body.value === 'string') {
    return new MarkdownString().appendCodeblock(body.value.slice(0, 32_768), body.language.slice(0, 32)).value;
  }
  // Links never receive command privileges. Images would perform network
  // requests merely by hovering; show the alt text instead.
  return text(typeof value === 'string' ? value : body?.value, 32_768)?.replace(/!\[/g, '[');
}

function edits(value: unknown) {
  if (!Array.isArray(value) || value.length > 10_000) return null;
  const results = [];
  let size = 0;
  for (const edit of value as TextEdit[]) {
    if (typeof edit?.newText !== 'string' || !span(edit.range)) return null;
    size += edit.newText.length;
    if (size > 3 * 1024 * 1024) return null;
    results.push(serializeEdit(edit));
  }
  return results;
}

function suggestion(item: CompletionItem): Suggestion | null {
  const label = text(typeof item?.label === 'string' ? item.label : item?.label?.label);
  if (!label) return null;
  const insert = item.textEdit?.newText ?? item.insertText;
  const snippet = typeof insert === 'object' && typeof insert?.value === 'string';
  const range = item.textEdit?.range || item.range;
  const value = text(typeof insert === 'object' ? insert?.value : insert, 65_536) ?? label;
  return {
    label, text: value, snippet, range: span(range && 'inserting' in range ? range.inserting : range),
    kind: Number.isInteger(item.kind) ? item.kind! : 0, detail: text(item.detail),
    documentation: markdown(item.documentation), sortText: text(item.sortText), filterText: text(item.filterText),
    preselect: item.preselect === true, additionalEdits: edits(item.additionalTextEdits) ?? undefined,
    commitCharacters: Array.isArray(item.commitCharacters)
      ? item.commitCharacters.filter(s => typeof s === 'string' && s.length === 1).slice(0, 32) : undefined,
  };
}

const index = (value: number) => Number.isInteger(value) && value >= 0 ? value : 0;

export function serializeProviderOutput(kind: ProviderKind, data: unknown): ProviderOutput | null {
  if (data == null) return null;
  switch (kind) {
    case 'actions':
    case 'lenses': return null; // Stored in HostActions with command arguments kept in the host.
    case 'format':
    case 'rangeFormat':
    case 'typeFormat': {
      const value = edits(data);
      return value ? { kind, value } : null;
    }
    case 'hover': {
      const hover = data as Hover;
      if (!hover.contents) return null;
      const list = Array.isArray(hover.contents) ? hover.contents : [hover.contents];
      const contents = list.slice(0, 32).map(markdown).filter((s): s is string => !!s);
      return contents.length ? { kind, value: { contents, range: span(hover.range) } } : null;
    }
    case 'completion': {
      const list = data as CompletionItem[] | CompletionList;
      const entries = Array.isArray(list) ? list : list.items;
      if (!Array.isArray(entries)) return null;
      let size = 0;
      const items = [];
      for (const input of entries.slice(0, 2000)) {
        const item = suggestion(input);
        if (!item) continue;
        size += JSON.stringify(item).length;
        if (size > 2 * 1024 * 1024) break;
        items.push(item);
      }
      return { kind, value: { items, incomplete: (!Array.isArray(list) && !!list.isIncomplete) || items.length < entries.length } };
    }
    case 'signature': {
      const help = data as SignatureHelp;
      if (!Array.isArray(help.signatures)) return null;
      const signatures = help.signatures.slice(0, 32).map(signature => ({
        label: text(signature.label) ?? '', documentation: markdown(signature.documentation),
        activeParameter: signature.activeParameter === undefined ? undefined : index(signature.activeParameter),
        parameters: (signature.parameters || []).slice(0, 64).map(param => ({
          label: Array.isArray(param.label) ? [index(param.label[0]), index(param.label[1])] as [number, number]
            : text(param.label) || '',
          documentation: markdown(param.documentation)?.slice(0, 1024),
        })),
      }));
      return { kind, value: { signatures, activeSignature: index(help.activeSignature), activeParameter: index(help.activeParameter) } };
    }
  }
}
