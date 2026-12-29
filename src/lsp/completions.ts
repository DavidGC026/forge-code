import type * as MonacoNS from 'monaco-editor';
import { isLspObject, validRange } from '../../electron/contracts/lsp.ts';
import { convertCompletionKind, documentation, monacoRange } from './responses.ts';

type Monaco = typeof MonacoNS;
type Model = MonacoNS.editor.ITextModel;
type Item = MonacoNS.languages.CompletionItem;
type Raw = Record<string, unknown>;

function text(value: unknown, limit = 4096): string | undefined {
  return typeof value === 'string' && value.length <= limit ? value : undefined;
}

function inBounds(model: Model, range: MonacoNS.IRange) {
  return range.endLineNumber <= model.getLineCount()
    && range.startColumn <= model.getLineMaxColumn(range.startLineNumber)
    && range.endColumn <= model.getLineMaxColumn(range.endLineNumber);
}

function editRange(model: Model, value: unknown, pos: MonacoNS.Position) {
  if (!validRange(value) || value.start.line !== pos.lineNumber - 1 || value.end.line !== value.start.line
    || value.start.character >= pos.column || value.end.character < pos.column - 1) return;
  const range = monacoRange(value);
  if (inBounds(model, range)) return range;
}

function readEdit(model: Model, pos: MonacoNS.Position, edit: unknown) {
  if (!isLspObject(edit) || typeof edit.newText !== 'string' || edit.newText.length > 262144) return;
  const simple = editRange(model, edit.range, pos);
  if (simple) return { range: simple, text: edit.newText };
  const insert = editRange(model, edit.insert, pos);
  const replace = editRange(model, edit.replace, pos);
  if (!insert || !replace || insert.startColumn !== replace.startColumn || insert.endColumn > replace.endColumn) return;
  return { range: { insert, replace }, text: edit.newText };
}

function before(a: MonacoNS.IRange, b: MonacoNS.IRange) {
  return a.endLineNumber < b.startLineNumber || (a.endLineNumber === b.startLineNumber
    && a.endColumn <= b.startColumn && (a.startColumn !== b.startColumn || a.startLineNumber !== b.startLineNumber));
}

/** An auto-import is one set of edits. Reject the set if a single edit
 * overlaps the chosen text, overlaps another edit or points off the model. */
function additional(model: Model, item: Item, raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 128) return;
  const taken = ['replace' in item.range ? item.range.replace : item.range];
  const edits: MonacoNS.editor.ISingleEditOperation[] = [];
  let budget = 1_048_576;
  for (const edit of raw) {
    if (!isLspObject(edit) || !validRange(edit.range) || typeof edit.newText !== 'string') return;
    const range = monacoRange(edit.range);
    budget -= edit.newText.length;
    if (budget < 0 || !inBounds(model, range) || taken.some(other => !before(range, other) && !before(other, range))) return;
    taken.push(range);
    edits.push({ range, text: edit.newText });
  }
  return edits;
}

function enrich(model: Model, item: Item, raw: Raw): Item {
  return {
    ...item,
    detail: text(raw.detail, 65_536) ?? item.detail,
    documentation: documentation(raw.documentation) ?? item.documentation,
    additionalTextEdits: additional(model, item, raw.additionalTextEdits) ?? item.additionalTextEdits,
  };
}

interface Pending {
  raw: Raw;
  model: Model;
  current: () => boolean;
}

export class NativeCompletions {
  private readonly pending = new WeakMap<Item, Pending>();

  read(monaco: Monaco, model: Model, pos: MonacoNS.Position, result: unknown, current: () => boolean)
    : MonacoNS.languages.CompletionList | undefined {
    const list = isLspObject(result) ? result : undefined;
    const items = Array.isArray(result) ? result : list?.items;
    if (!Array.isArray(items)) return;
    const word = model.getWordUntilPosition(pos);
    const fallback = { startLineNumber: pos.lineNumber, startColumn: word.startColumn,
      endLineNumber: pos.lineNumber, endColumn: pos.column };
    const suggestions: Item[] = [];
    for (const raw of items.slice(0, 12_000)) {
      if (!isLspObject(raw)) continue;
      const label = text(raw.label);
      if (!label) continue;
      const edit = readEdit(model, pos, raw.textEdit);
      if (raw.textEdit !== undefined && !edit) continue;
      const api = monaco.languages;
      const deprecated = raw.deprecated === true || (Array.isArray(raw.tags) && raw.tags.includes(1));
      const item = enrich(model, {
        label, kind: convertCompletionKind(monaco, typeof raw.kind === 'number' ? raw.kind : undefined),
        insertText: edit?.text ?? text(raw.insertText, 262144) ?? label,
        range: edit?.range ?? fallback, sortText: text(raw.sortText), filterText: text(raw.filterText),
        insertTextRules: raw.insertTextFormat === 2 ? api.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
        tags: deprecated ? [api.CompletionItemTag.Deprecated] : undefined,
        preselect: raw.preselect === true,
      }, raw);
      if (raw.data !== undefined) this.pending.set(item, { model, raw, current });
      suggestions.push(item);
    }
    return { suggestions, incomplete: list?.isIncomplete === true || items.length > 12_000 };
  }

  /** TypeScript advertises the source module in detail but supplies the import
   * edit only during resolution. A quick Enter can outrun that second request.
   * Resolve at most three matching imports before making them selectable. */
  async prepare(list: MonacoNS.languages.CompletionList, prefix: string, token: MonacoNS.CancellationToken) {
    if (!prefix || token.isCancellationRequested) return;
    const start = prefix.toLowerCase();
    const indexes: number[] = [];
    for (const [index, item] of list.suggestions.entries()) {
      if (item.detail && this.pending.has(item) && typeof item.label === 'string'
        && item.label.toLowerCase().startsWith(start)) indexes.push(index);
      if (indexes.length === 3) break;
    }
    await Promise.all(indexes.map(async index => {
      list.suggestions[index] = await this.resolve(list.suggestions[index], token);
    }));
  }

  async resolve(item: Item, token: MonacoNS.CancellationToken): Promise<Item> {
    const pending = this.pending.get(item);
    if (!pending || token.isCancellationRequested || !pending.current()) return item;
    // Keep the handle on cancellation. Monaco can request the same item again
    // after the focused row changes or the suggestion widget reopens.
    try {
      const raw = await window.electronAPI.lsp.request('completionItem/resolve', pending.raw);
      if (isLspObject(raw) && !token.isCancellationRequested && pending.current()) {
        this.pending.delete(item);
        return enrich(pending.model, item, raw);
      }
    } catch {
      // An unavailable description should leave the original suggestion usable.
    }
    return item;
  }
}
