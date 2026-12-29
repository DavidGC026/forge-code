import { span } from './spans';
import { navigationOutput } from './navigation-output';
import type { ProviderKind, ProviderOutput, Suggestion } from '../../extensions/domain/providers';
import { edits, markdown, text } from './provider-text';
export { markdown } from './provider-text';
import { type CompletionItem, type CompletionList, type Hover, type SignatureHelp } from './language-types';

function suggestion(item: CompletionItem): Suggestion | null {
  const label = text(typeof item?.label === 'string' ? item.label : item?.label?.label);
  if (!label) return null;
  const insert = item.textEdit?.newText ?? item.insertText;
  const snippet = typeof insert === 'object' && typeof insert?.value === 'string';
  const range = item.textEdit?.range || item.range;
  const parts = typeof item.label === 'string' ? undefined : item.label;
  const replacement = range && 'replacing' in range ? span(range.replacing) : undefined;
  const insertion = span(range && 'inserting' in range ? range.inserting : range);
  const compatible = replacement && insertion && insertion.startLine === insertion.endLine &&
    insertion.endLine === replacement.startLine && replacement.startLine === replacement.endLine &&
    insertion.startCharacter === replacement.startCharacter && insertion.endCharacter <= replacement.endCharacter;
  const value = text(typeof insert === 'object' ? insert?.value : insert, 65_536) ?? label;
  return {
    label, text: value, snippet, range: insertion, replaceRange: compatible ? replacement : undefined,
    keepWhitespace: item.keepWhitespace === true, deprecated: Array.isArray(item.tags) && item.tags.includes(1),
    labelDetail: text(parts?.detail), description: text(parts?.description),
    kind: Number.isInteger(item.kind) ? item.kind! : 0, detail: text(item.detail),
    documentation: markdown(item.documentation), sortText: text(item.sortText), filterText: text(item.filterText),
    preselect: item.preselect === true, additionalEdits: edits(item.additionalTextEdits) ?? undefined,
    commitCharacters: Array.isArray(item.commitCharacters)
      ? item.commitCharacters.filter(s => typeof s === 'string' && s.length === 1).slice(0, 32) : undefined,
  };
}

const index = (value: number) => Number.isInteger(value) && value >= 0 ? value : 0;

export function serializeProviderOutput(kind: ProviderKind, data: unknown, uri?: string,
  keep?: (item: CompletionItem) => number): ProviderOutput | null {
  if (data == null) return null;
  switch (kind) {
    default: return navigationOutput(kind, data, uri);
    case 'semantic':
    case 'semanticRange':
    case 'paste':
    case 'workspaceSymbols':
    case 'callHierarchy':
    case 'typeHierarchy':
    case 'colors':
    case 'links':
    case 'linked':
    case 'inlays':
    case 'rename':
    case 'actions':
    case 'lenses': return null; // These providers have dedicated handlers in the host.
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
        if (keep) item.handle = keep(input);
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
