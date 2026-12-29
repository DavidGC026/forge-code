import type { DocumentRegistry } from './document-registry';
import { EventEmitter, Uri } from './vscode-api/primitives';
import { NotebookCellData, NotebookData, type NotebookRange } from './vscode-api/notebook-types';
import type { TextDocument } from './vscode-api/text-document';
import { OwnedEvents } from './vscode-api/owned-events';
import { RpcError } from '../extensions/domain/rpc-protocol';

interface Cell {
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
  add(cell: Cell) { this.cells.push(cell); }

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
  cellChanges: { cell: Cell; document?: TextDocument; outputs?: Cell['outputs'] }[];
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

  constructor(private readonly documents: DocumentRegistry) {
    documents.onDidChangeTextDocument(({ document }) => {
      const cell = this.cells.get(document);
      if (!cell) return;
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
          throw new RpcError('UNSUPPORTED_API', 'No se ha registrado un serializador para este archivo.');
        }
        const uri = Uri.from({ scheme: 'untitled', path: '/Notebook-' + (this.sequence + 1) });
        return this.open(owner, uri, source, data ?? new NotebookData([]));
      },
    };
  }

  open(owner: string, uri: Uri, notebookType: string, data: NotebookData, persist?: Save) {
    const known = this.get(uri);
    if (known) return known;
    if (this.notebooks.size >= 64 || !notebookType || !Array.isArray(data?.cells) || data.cells.length > 2000 ||
      data.cells.some(cell => !cell || ![1, 2].includes(cell.kind) || typeof cell.languageId !== 'string'
        || !cell.languageId || typeof cell.value !== 'string') ||
      data.cells.reduce((size, c) => size + c.value.length, 0) > 4 * 1024 * 1024) {
      throw new RpcError('INVALID_PAYLOAD', 'El notebook no es válido o excede el límite del host.');
    }
    const id = ++this.sequence;
    const notebook = new HostNotebook(uri, notebookType, persist && (async next => {
      const version = notebook.version;
      if (!await persist(next) || notebook.isClosed || notebook.version !== version) return false;
      notebook.isDirty = false;
      for (const cell of notebook.getCells()) this.documents.save(cell.document.fileName);
      this.saved.fire(notebook);
      return true;
    }));
    notebook.metadata = data.metadata ?? {};
    notebook.isDirty = notebook.isUntitled;
    this.notebooks.set(uri.toString(), { owner, notebook });
    data.cells.forEach((entry, index) => {
      const document = this.documents.adopt({
        uri: 'vscode-notebook-cell://forge/' + id + '/' + index, languageId: entry.languageId,
        content: entry.value, version: 1, isDirty: false,
      });
      const cell = { notebook, index, document, kind: entry.kind, metadata: entry.metadata ?? {},
        outputs: entry.outputs ?? [], executionSummary: entry.executionSummary };
      notebook.add(cell);
      this.cells.set(document, cell);
    });
    this.opened.fire(notebook);
    return notebook;
  }

  close(notebook: HostNotebook) {
    if (this.get(notebook.uri) !== notebook) return;
    this.notebooks.delete(notebook.uri.toString());
    notebook.isClosed = true;
    for (const cell of notebook.getCells()) {
      this.cells.delete(cell.document);
      this.documents.close(cell.document.fileName);
      cell.index = -1;
    }
    this.closed.fire(notebook);
  }

  release(owner?: string) {
    this.events.release(owner);
    for (const record of this.notebooks.values()) {
      if (!owner || owner === record.owner) this.close(record.notebook);
    }
  }
}
