import type { editor, IDisposable, IRange, Selection } from 'monaco-editor';
import { documentMatcher } from '../../../electron/extensions/domain/document-matcher';
import type { PasteChoice, PasteInput } from '../../../electron/extensions/domain/paste';
import { rangeOf, textEdit, toSpan, type ProviderBinding } from './binding';

type Editor = editor.IStandaloneCodeEditor;
type Entry = { binding: ProviderBinding; score: ReturnType<typeof documentMatcher> };
const marker = 'application/x-forge-copy';
const limit = 512 * 1024;

function metadata(clipboard: DataTransfer) {
  try {
    const value = JSON.parse(clipboard.getData('vscode-editor-data'));
    return { empty: value?.isFromEmptySelection === true, multicursor: Array.isArray(value?.multicursorText) };
  } catch { return { empty: false, multicursor: false }; }
}

function ordered(model: editor.ITextModel, providers: Set<Entry>, phase: 'provide' | 'prepare') {
  if (model.uri.scheme !== 'file') return [];
  const doc = { uri: model.uri, languageId: model.getLanguageId(), resource: model.uri.fsPath };
  return [...providers].filter(p => p.binding.entry.paste?.[phase])
    .map(({ binding, score }) => ({ binding, rank: score(doc) }))
    .filter(p => p.rank).sort((a, b) => b.rank - a.rank).slice(0, 16).map(p => p.binding);
}

function validEdits(model: editor.ITextModel, selections: Selection[], edit: PasteChoice) {
  const ranges: IRange[] = [...selections, ...(edit.additional ?? []).map(rangeOf)];
  const positions: { start: number; end: number }[] = [];
  for (const range of ranges) {
    if (!model.validateRange(range).equalsRange(range)) return false;
    positions.push({ start: model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }),
      end: model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn }) });
  }
  positions.sort((a, b) => a.start - b.start || a.end - b.end);
  return positions.every((entry, i) => !i || positions[i - 1].end <= entry.start);
}

function apply(editor: Editor, selections: Selection[], edit: PasteChoice, api: ProviderBinding['monaco']) {
  const model = editor.getModel();
  if (!model || !validEdits(model, selections, edit)) return false;
  if (edit.snippet) {
    if (edit.additional?.length) return false;
    const snippets = editor.getContribution<{ insert(text: string): void; dispose(): void }>('snippetController2');
    if (!snippets) return false;
    snippets.insert(edit.text);
    return true;
  }
  const edits = [
    ...selections.map(range => ({ range, text: edit.text, forceMoveMarkers: true })),
    ...(edit.additional ?? []).map(textEdit),
  ];
  editor.pushUndoStop();
  const done = editor.executeEdits('forge.paste', edits, inverse =>
    inverse.slice(0, selections.length).map(item => {
      const end = item.range.getEndPosition();
      return new api.Selection(end.lineNumber, end.column, end.lineNumber, end.column);
    }));
  editor.pushUndoStop();
  return done;
}

/** Only user copy/paste events are used. No clipboard polling or DOM reads
 * outside the active text editor. Monaco keeps native multi-cursor semantics. */
class PasteBindings {
  private providers = new Set<Entry>();
  private copied?: { id: string; done: Promise<unknown> };

  register(binding: ProviderBinding): IDisposable | undefined {
    if (binding.entry.kind !== 'paste') return;
    const source = { binding, score: documentMatcher(binding.entry.filters) };
    this.providers.add(source);
    return { dispose: () => { this.providers.delete(source); } };
  }

  attach(editor: Editor) {
    // Monaco's paste handler stops propagation on its container. Observe
    // one level earlier, checking the composed path for this editor only.
    const container = editor.getContainerDomNode();
    const element = container.parentElement;
    if (!element) return;
    let cancel: (() => void) | undefined;
    const copy = (event: ClipboardEvent) => {
      if (!event.composedPath().includes(container) || !event.isTrusted || !event.clipboardData || !editor.hasTextFocus()) return;
      const model = editor.getModel();
      const selections = editor.getSelections();
      if (!model || !selections?.length || selections.length > 100) return;
      const sources = ordered(model, this.providers, 'prepare');
      if (!sources.length) return;
      const empty = selections.length === 1 && selections[0].isEmpty();
      const ranges = empty ? [model.getFullModelRange().setStartPosition(selections[0].startLineNumber, 1)
        .setEndPosition(selections[0].startLineNumber, model.getLineMaxColumn(selections[0].startLineNumber))] : selections;
      if (ranges.reduce((sum, r) => sum + model.getValueLengthInRange(r), 0) > limit) return;
      const text = ranges.map(r => model.getValueInRange(r)).join(model.getEOL());
      if (!text) return;
      const id = crypto.randomUUID();
      event.clipboardData.setData(marker, id);
      const paste: PasteInput = { phase: 'copy', text, empty, copyId: id, ranges: ranges.map(toSpan) };
      const source = new sources[0].monaco.CancellationTokenSource();
      const timer = setTimeout(() => source.cancel(), 1500);
      this.copied = { id, done: Promise.all(sources.map(p => p.request('paste', model, source.token, { paste })))
        .finally(() => { clearTimeout(timer); source.dispose(); }) };
    };
    const paste = (event: ClipboardEvent) => {
      const clipboard = event.clipboardData;
      if (!event.composedPath().includes(container) || !event.isTrusted || event.defaultPrevented || !clipboard || !editor.hasTextFocus() || clipboard.files.length) return;
      const model = editor.getModel();
      const selections = editor.getSelections();
      if (!model || !selections?.length || selections.length > 100) return;
      const sources = ordered(model, this.providers, 'provide');
      if (!sources.length || editor.getOption(sources[0].monaco.editor.EditorOption.readOnly)) return;
      const text = clipboard.getData('text/plain');
      if (!text || text.length > limit) return;
      const { empty, multicursor } = metadata(clipboard);
      if (empty || multicursor) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel?.();
      const id = clipboard.getData(marker);
      const copied = id === this.copied?.id ? this.copied : undefined;
      const input: PasteInput = { phase: 'paste', text, empty, copyId: copied?.id, ranges: selections.map(toSpan) };
      const source = new sources[0].monaco.CancellationTokenSource();
      const stop = () => source.cancel();
      cancel = stop;
      const listeners = [editor.onDidChangeCursorSelection(stop), editor.onDidChangeModel(stop),
        editor.onDidBlurEditorText(stop), model.onDidChangeContent(stop), model.onWillDispose(stop)];
      let timeout = false;
      const deadline = setTimeout(() => {
        if (source.token.isCancellationRequested) return;
        timeout = true;
        stop();
      }, 1500);
      const version = model.getVersionId();
      const start = async () => {
        await copied?.done;
        if (source.token.isCancellationRequested) return;
        const groups = await Promise.all(sources.map(async binding => {
          const edits = await binding.request('paste', model, source.token, { paste: input });
          return (edits ?? []).map(edit => ({ binding, edit }));
        }));
        const rows = groups.flat();
        const winner = rows.find(({ edit }) => !edit.yieldTo?.some(kind => kind === 'text' || kind === 'text.plain' ||
          rows.some(row => row.edit !== edit && (row.edit.kind === kind || row.edit.kind.startsWith(kind + '.')))));
        if (!winner || source.token.isCancellationRequested) return;
        const { binding, edit } = winner;
        if (!edit.handle) return edit;
        return (await binding.request('paste', model, source.token, { resolve: edit.handle }))?.[0];
      };
      void start().catch(() => undefined).then(edit => {
        if (cancel !== stop || (source.token.isCancellationRequested && !timeout) ||
            model.isDisposed() || editor.getModel() !== model || model.getVersionId() !== version || !editor.hasTextFocus() ||
            !selections.every((s, i) => editor.getSelections()?.[i]?.equalsSelection(s))) return;
        if (!timeout && edit && apply(editor, selections, edit, sources[0].monaco)) return;
        editor.trigger('keyboard', 'paste', { text, pasteOnNewLine: false, multicursorText: null, mode: null });
      }).finally(() => {
        clearTimeout(deadline);
        if (cancel === stop) cancel = undefined;
        listeners.forEach(item => item.dispose());
        source.dispose();
      });
    };
    element.addEventListener('copy', copy, true);
    element.addEventListener('paste', paste, true);
    editor.onDidDispose(() => {
      cancel?.();
      element.removeEventListener('copy', copy, true);
      element.removeEventListener('paste', paste, true);
    });
  }
}

export const pastes = new PasteBindings();
