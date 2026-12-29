import type { DocumentRegistry } from './document-registry';
import { EventEmitter, Uri } from './vscode-api/primitives';
import { NotebookCellData, NotebookData, NotebookRange } from './vscode-api/notebook-types';
import type { TextDocument } from './vscode-api/text-document';
import { OwnedEvents } from './vscode-api/owned-events';
import { fromNotebook, toNotebook } from './notebook-codec';
import type { BookData } from '../extensions/domain/notebook-data';
import { RpcError } from '../extensions/domain/rpc-protocol';

export interface Cell {
  id: string;
  index: number;
  notebook: HostNotebook;
  kind: number;
  document: TextDocument;
  metadata: Record<string, unknown>;
  outputs: NonNullable<NotebookCellData['outputs']>;
  executionSummary: NotebookCellData['executionSummary'];
}
type Save = (data: NotebookData) => Promise<boolean>;
export class HostNotebook {
  private readonly cells: Cell[] = [];
  metadata: Record<string, unknown> = {};
  version = 1;
  isClosed = false;
  isDirty = false;

  constructor(readonly uri: Uri, readonly notebookType: string, private readonly persist?: Save) {}
  get isUntitled() { return this.uri.scheme === 'untitled'; }
  get cellCount() { return this.cells.length; }
  cellAt(index: number) {
    if (!Number.isInteger(index) || !this.cells[index]) throw new RangeError('Celda inexistente.');
    return this.cells[index];
  }
  getCells(range?: NotebookRange) { return this.cells.slice(range?.start, range?.end); }
  replace(cells: Cell[]) { this.cells.splice(0, this.cells.length, ...cells); }

  data() { return fromNotebook(this.snapshot(), this.cells.map(cell => cell.id)); }

  snapshot() {
    const data = new NotebookData(this.cells.map(cell => {
      const entry = new NotebookCellData(cell.kind, cell.document.getText(), cell.document.languageId);
      entry.metadata = cell.metadata;
      entry.outputs = cell.outputs;
      entry.executionSummary = cell.executionSummary;
      return entry;
    }));
    data.metadata = this.metadata;
    return data;
  }

  async save() {
    if (this.isClosed || !this.persist) return false;
    if (!this.isDirty) return true;
    return this.persist(this.snapshot());
  }
}

interface Change {
  notebook: HostNotebook;
  cellChanges: { cell: Cell; document?: TextDocument; outputs?: Cell['outputs'];
    executionSummary?: Cell['executionSummary']; metadata?: Cell['metadata'] }[];
  contentChanges: unknown[];
  metadata?: Record<string, unknown>;
}

export class NotebookRegistry {
  private readonly opened = new EventEmitter<HostNotebook>();
  private readonly closed = new EventEmitter<HostNotebook>();
  private readonly saved = new EventEmitter<HostNotebook>();
  private readonly changed = new EventEmitter<Change>();
  private readonly events = new OwnedEvents();
  private readonly notebooks = new Map<string, { owner: string; notebook: HostNotebook }>();
  private readonly cells = new Map<TextDocument, Cell>();
  private sequence = 0;
  private cellId = 0;
  private updating = new Set<HostNotebook>();
  load?: (owner: string, uri: Uri) => Promise<HostNotebook>;

  constructor(private readonly documents: DocumentRegistry) {
    documents.onDidChangeTextDocument(({ document }) => {
      const cell = this.cells.get(document);
      if (!cell || this.updating.has(cell.notebook)) return;
      const { notebook } = cell;
      notebook.version++;
      notebook.isDirty = true;
      this.changed.fire({ notebook, cellChanges: [{ cell, document }], contentChanges: [] });
    });
  }

  get all() { return [...this.notebooks.values()].map(entry => entry.notebook); }
  get(uri: Uri) { return this.notebooks.get(uri.toString())?.notebook; }

  api(owner: string) {
    return {
      onDidOpenNotebookDocument: this.events.wrap(owner, this.opened.event),
      onDidChangeNotebookDocument: this.events.wrap(owner, this.changed.event),
      onDidSaveNotebookDocument: this.events.wrap(owner, this.saved.event),
      onDidCloseNotebookDocument: this.events.wrap(owner, this.closed.event),
      openNotebookDocument: async (source: string | Uri, data?: NotebookData) => {
        if (typeof source !== 'string') {
          const known = this.get(source);
          if (known) return known;
          if (this.load) return this.load(owner, source);
          throw new RpcError('UNSUPPORTED_API', 'No se ha registrado un serializador para este archivo.');
        }
        const uri = Uri.from({ scheme: 'untitled', path: '/Notebook-' + (this.sequence + 1) });
        return this.open(owner, uri, source, data ?? new NotebookData([]));
      },
    };
  }

  open(owner: string, uri: Uri, notebookType: string, data: NotebookData, persist?: Save, ids?: string[]) {
    const known = this.get(uri);
    if (known) return known;
    if (this.notebooks.size >= 64 || !notebookType || !Array.isArray(data?.cells) || data.cells.length > 2000 ||
      data.cells.some(cell => !cell || ![1, 2].includes(cell.kind) || typeof cell.languageId !== 'string'
        || !cell.languageId || typeof cell.value !== 'string') ||
      data.cells.reduce((size, c) => size + c.value.length, 0) > 4 * 1024 * 1024) {
      throw new RpcError('INVALID_PAYLOAD', 'El notebook no es válido o excede el límite del host.');
    }
    fromNotebook(data, ids);
    this.sequence++;
    const notebook = new HostNotebook(uri, notebookType, persist && (async next => {
      const version = notebook.version;
      if (!await persist(next) || notebook.isClosed || notebook.version !== version) return false;
      this.markSaved(notebook);
      return true;
    }));
    notebook.metadata = data.metadata ?? {};
    notebook.isDirty = notebook.isUntitled;
    this.notebooks.set(uri.toString(), { owner, notebook });
    notebook.replace(data.cells.map((entry, index) =>
      this.createCell(notebook, ids?.[index] ?? 'c' + index, entry, index)));
    this.opened.fire(notebook);
    return notebook;
  }

  private createCell(notebook: HostNotebook, id: string, entry: NotebookCellData, index: number): Cell {
    const document = this.documents.adopt({
      uri: 'vscode-notebook-cell://forge/' + this.sequence + '/' + ++this.cellId,
      languageId: entry.languageId, content: entry.value, version: 1, isDirty: false,
    });
    const cell = { notebook, id, index, document, kind: entry.kind, metadata: entry.metadata ?? {},
      outputs: entry.outputs ?? [], executionSummary: entry.executionSummary };
    this.cells.set(document, cell);
    return cell;
  }

  /** Reconcile by cell id. An extension may retain a TextDocument across
   * inserts and moves, so rebuilding the entire registry loses identity. */
  sync(notebook: HostNotebook, data: BookData, dirty: boolean) {
    if (this.get(notebook.uri) !== notebook) return false;
    const previous = notebook.getCells();
    const before = notebook.data();
    const old = new Map(previous.map((cell, index) => [cell.id, { cell, data: before.cells[index] }]));
    const next = toNotebook(data);
    const changes: Change['cellChanges'] = [];
    this.updating.add(notebook);
    try {
      const cells = next.cells.map((entry, index) => {
        const current = data.cells[index];
        const found = old.get(current.id);
        if (!found || found.cell.kind !== entry.kind) return this.createCell(notebook, current.id, entry, index);
        old.delete(current.id);
        const { cell } = found;
        cell.index = index;
        const change: Change['cellChanges'][number] = { cell };
        if (found.data.value !== current.value || found.data.languageId !== current.languageId) {
          this.documents.change(cell.document.fileName, {
            content: current.value, languageId: current.languageId, version: cell.document.version + 1, isDirty: dirty,
          });
          change.document = cell.document;
        }
        if (JSON.stringify(found.data.metadata) !== JSON.stringify(current.metadata))
          change.metadata = cell.metadata = entry.metadata ?? {};
        if (JSON.stringify(found.data.outputs) !== JSON.stringify(current.outputs))
          change.outputs = cell.outputs = entry.outputs ?? [];
        if (JSON.stringify(found.data.executionSummary) !== JSON.stringify(current.executionSummary))
          change.executionSummary = cell.executionSummary = entry.executionSummary;
        if (Object.keys(change).length > 1) changes.push(change);
        return cell;
      });
      for (const { cell } of old.values()) this.closeCell(cell);
      const structure = cells.length !== previous.length || cells.some((cell, i) => cell !== previous[i]);
      const metadata = JSON.stringify(notebook.metadata) !== JSON.stringify(data.metadata ?? {});
      notebook.isDirty = dirty;
      if (!structure && !changes.length && !metadata) return true;
      notebook.metadata = next.metadata ?? {};
      notebook.replace(cells);
      notebook.version++;
      this.changed.fire({
        notebook, cellChanges: changes, ...(metadata && { metadata: notebook.metadata }),
        contentChanges: structure ? [{ range: new NotebookRange(0, previous.length), addedCells: cells, removedCells: previous }] : [],
      });
      return true;
    } finally { this.updating.delete(notebook); }
  }

  output(cell: Cell, dirty: boolean) {
    const notebook = cell.notebook;
    if (this.cells.get(cell.document) !== cell || notebook.isClosed) return;
    notebook.version++;
    notebook.isDirty ||= dirty;
    this.changed.fire({ notebook, cellChanges: [{ cell, outputs: cell.outputs, executionSummary: cell.executionSummary }],
      contentChanges: [] });
  }

  markSaved(notebook: HostNotebook) {
    if (notebook.isClosed) return;
    notebook.isDirty = false;
    for (const cell of notebook.getCells()) this.documents.save(cell.document.fileName);
    this.saved.fire(notebook);
  }

  private closeCell(cell: Cell) {
    this.cells.delete(cell.document);
    this.documents.close(cell.document.fileName);
    cell.index = -1;
  }

  close(notebook: HostNotebook) {
    if (this.get(notebook.uri) !== notebook) return;
    this.notebooks.delete(notebook.uri.toString());
    notebook.isClosed = true;
    for (const cell of notebook.getCells()) this.closeCell(cell);
    this.closed.fire(notebook);
  }

  release(owner?: string) {
    this.events.release(owner);
    for (const record of this.notebooks.values()) {
      if (!owner || owner === record.owner) this.close(record.notebook);
    }
  }
}
