/**
 * The documents the host knows about, and the events extensions subscribe to.
 *
 * Main is the source of truth (it mirrors the renderer); this side keeps the
 * `TextDocument` instances and fires `onDidOpen/Change/Save/Close`. Two
 * decisions matter:
 *
 * - **A document instance is stable.** An extension stores the document it
 *   was handed in `onDidOpenTextDocument` and reads it later; handing out a
 *   new object on every change would freeze its view of the file without any
 *   error to explain it.
 * - **Events are shared by every extension**, but each subscription belongs
 *   to the extension that made it, so `deactivate` takes its listeners with
 *   it (the ownership pattern of `HostCommandRegistry`).
 */
import { SaveEvents } from './vscode-api/save-event';
import { EventEmitter, Range } from './vscode-api/primitives';
import type { Event } from './vscode-api/primitives';
import { TextDocument } from './vscode-api/text-document';
import type { TextDocumentState } from './vscode-api/text-document';

export interface TextDocumentChangeEvent {
  document: TextDocument;
  contentChanges: readonly { range: Range; rangeOffset: number; rangeLength: number; text: string }[];
  reason: undefined;
}

export class DocumentRegistry {
  readonly willSave = new SaveEvents();
  private readonly adopted = new Set<string>();
  private readonly documents = new Map<string, TextDocument>();
  private readonly onOpen = new EventEmitter<TextDocument>();
  private readonly onChange = new EventEmitter<TextDocumentChangeEvent>();
  private readonly onSave = new EventEmitter<TextDocument>();
  private readonly onClose = new EventEmitter<TextDocument>();
  private readonly requestSave: ((uri: string, version: number) => Promise<boolean>) | null;

  constructor(requestSave?: (uri: string, version: number) => Promise<boolean>) {
    this.requestSave = requestSave ?? null;
  }

  get textDocuments(): TextDocument[] {
    return [...this.documents.values()];
  }

  get onDidOpenTextDocument(): Event<TextDocument> {
    return this.onOpen.event;
  }

  get onDidChangeTextDocument(): Event<TextDocumentChangeEvent> {
    return this.onChange.event;
  }

  get onDidSaveTextDocument(): Event<TextDocument> {
    return this.onSave.event;
  }

  get onDidCloseTextDocument(): Event<TextDocument> {
    return this.onClose.event;
  }

  get(uri: string): TextDocument | undefined {
    return this.documents.get(uri);
  }

  /** Seeds the registry without firing events: this is the state that
   *  already existed when the host started, not something that happened. */
  reset(states: TextDocumentState[]): void {
    this.adopted.clear();
    this.documents.clear();
    for (const state of states) {
      this.documents.set(state.uri, this.create(state));
    }
  }

  openVersion(uri: string) {
    return this.adopted.has(uri) ? null : this.get(uri)?.version ?? null;
  }

  open(state: TextDocumentState): TextDocument {
    this.adopted.delete(state.uri);
    const existing = this.documents.get(state.uri);
    if (existing) {
      // A re-open of something already tracked is a change, not a second
      // open: firing `onDidOpen` twice makes extensions register duplicates.
      this.change(state.uri, state);
      return existing;
    }
    const document = this.create(state);
    this.documents.set(state.uri, document);
    this.onOpen.fire(document);
    return document;
  }

  change(uri: string, state: Partial<TextDocumentState>): TextDocument | null {
    const document = this.documents.get(uri);
    // A change for something never opened is dropped: inventing the document
    // here would give extensions a file with no `onDidOpen` behind it.
    if (!document) return null;
    const contentChanges = diffText(document, state.content);
    document.update(state);
    this.onChange.fire({ document, contentChanges, reason: undefined });
    return document;
  }

  save(uri: string, state?: Partial<TextDocumentState>): TextDocument | null {
    const document = this.documents.get(uri);
    if (!document) return null;
    if (state?.content !== undefined && state.content !== document.getText()) this.change(uri, state);
    document.update({ ...state, isDirty: false });
    this.onSave.fire(document);
    return document;
  }

  close(uri: string): TextDocument | null {
    const document = this.documents.get(uri);
    if (!document) return null;
    this.adopted.delete(uri);
    this.documents.delete(uri);
    document.update({ isClosed: true });
    this.onClose.fire(document);
    return document;
  }

  /** Documents opened by `workspace.openTextDocument` for a file with no
   *  editor: they are readable but never fire lifecycle events. */
  adopt(state: TextDocumentState): TextDocument {
    const existing = this.documents.get(state.uri);
    if (existing) return existing;
    this.adopted.add(state.uri);
    const document = this.create(state);
    this.documents.set(state.uri, document);
    this.onOpen.fire(document);
    return document;
  }

  dispose(): void {
    this.adopted.clear();
    this.documents.clear();
    this.onOpen.dispose();
    this.onChange.dispose();
    this.onSave.dispose();
    this.willSave.dispose();
    this.onClose.dispose();
  }

  private create(state: TextDocumentState): TextDocument {
    return new TextDocument(state, (document) => (
      this.requestSave && !this.willSave.inProgress(document) ? this.requestSave(document.fileName, document.version) : Promise.resolve(false)
    ));
  }
}

/** Produce one contiguous replacement per synchronized revision. Offsets
 * refer to the old UTF-16 text. Never split a surrogate pair or a CRLF. */
function diffText(document: TextDocument, next?: string): TextDocumentChangeEvent['contentChanges'] {
  const before = document.getText();
  if (next === undefined || next === before) return [];
  const split = (text: string, offset: number) => offset > 0 && offset < text.length && (
    (text[offset - 1] === '\r' && text[offset] === '\n') ||
    (/[\uD800-\uDBFF]/.test(text[offset - 1]) && /[\uDC00-\uDFFF]/.test(text[offset]))
  );
  let start = 0;
  while (start < before.length && before[start] === next[start]) start++;
  if (split(before, start) || split(next, start)) start--;
  let end = before.length;
  let newEnd = next.length;
  while (end > start && newEnd > start && before[end - 1] === next[newEnd - 1]) { end--; newEnd--; }
  if (split(before, end) || split(next, newEnd)) { end++; newEnd++; }
  return [{
    range: new Range(document.positionAt(start), document.positionAt(end)),
    rangeOffset: start, rangeLength: end - start, text: next.slice(start, newEnd),
  }];
}
