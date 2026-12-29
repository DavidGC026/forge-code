import { asExtension } from '../owner';
import type { FeaturePorts } from '../feature-ports';
import { CancellationTokenSource, Disposable, Uri, type CancellationToken } from '../vscode-api/primitives';
import type { NotebookData } from '../vscode-api/notebook-types';
import type { HostNotebook, NotebookRegistry } from '../notebook-registry';
import { fromNotebook, toNotebook } from '../notebook-codec';
import { bookLimits, encodeBook, parseBook, persistentData, type Transient } from '../../extensions/domain/notebook-data';
import type { BookEvent, BookResult, BookUpdate } from '../../extensions/domain/notebook-protocol';
import { viewType } from '../../extensions/domain/webviews';
import { RendererMessaging } from './messaging';
import { HostControllers } from './controllers';
import { NotebookEditors } from './editors';

type Serializer = {
  deserializeNotebook(bytes: Uint8Array, token: CancellationToken): NotebookData | PromiseLike<NotebookData>;
  serializeNotebook(data: NotebookData, token: CancellationToken): Uint8Array | PromiseLike<Uint8Array>;
};
type Registration = { serializer: Serializer; options: Transient; dispose(): void };
export type BookEntry = {
  owner: string; key: number; notebook: HostNotebook; registration: Registration;
};

export class HostNotebooks {
  private serializers = new Map<string, Registration>();
  private books = new Map<number, BookEntry>();
  private pending = new Map<number, CancellationTokenSource>();
  readonly messaging: RendererMessaging;
  readonly controllers: HostControllers;
  readonly editors: NotebookEditors;
  constructor(private ports: FeaturePorts, private registry: NotebookRegistry) {
    this.controllers = new HostControllers(ports, registry, this.books);
    this.editors = new NotebookEditors(ports, book => [...this.books.values()].find(item => item.notebook === book));
    this.messaging = new RendererMessaging(ports, this.editors, this.books);
    registry.load = async (owner, uri) => {
      if (!(uri instanceof Uri) || uri.scheme !== 'file' || uri.authority) throw new Error('Se requiere un cuaderno local.');
      const answer = await this.send(owner, { action: 'open', file: uri.fsPath });
      const book = answer?.ok && this.books.get(answer.key);
      if (!book || book.owner !== owner || book.notebook.uri.toString() !== uri.toString())
        throw new Error('No se pudo abrir el cuaderno con un serializador de esta extensión.');
      return book.notebook;
    };
  }
  private async send(owner: string, change: BookUpdate) {
    return await this.ports.send(owner, 'notebooks', change) as BookResult;
  }

  workspace(owner: string) {
    return {
      registerNotebookSerializer: (type: string, serializer: Serializer, options: Transient = {}) => {
        const id = JSON.stringify([owner, type]);
        if (!viewType(type) || typeof serializer?.serializeNotebook !== 'function' ||
            typeof serializer.deserializeNotebook !== 'function' || this.serializers.has(id) ||
            this.serializers.size >= 256) throw new TypeError('Serializador de cuaderno no válido o duplicado.');
        const item: Registration = {
          serializer, options, dispose: () => {
            if (this.serializers.get(id) !== item) return;
            this.serializers.delete(id);
            for (const book of this.books.values()) if (book.registration === item) this.close(book);
          },
        };
        this.serializers.set(id, item);
        return new Disposable(item.dispose);
      },
    };
  }

  private async bounded<T>(key: number, action: (token: CancellationToken) => T | PromiseLike<T>): Promise<T> {
    if (this.pending.has(key)) throw new Error('Ya hay una operación de cuaderno en curso.');
    const source = new CancellationTokenSource();
    this.pending.set(key, source);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      source.token.onCancellationRequested(() => reject(new Error('Se canceló la operación del cuaderno.')));
      timer = setTimeout(() => source.cancel(), 12000);
    });
    try { return await Promise.race([Promise.resolve().then(() => action(source.token)), timeout]); }
    finally { clearTimeout(timer); this.pending.delete(key); source.dispose(); }
  }

  private async load(owner: string, query: Extract<BookEvent, { action: 'load' }>) {
    const { key, type, file, bytes } = query;
    const id = JSON.stringify([owner, type]);
    const registration = this.serializers.get(id);
    if (!registration || !file || !viewType(type) || this.books.size >= bookLimits.documents && !this.books.has(key))
      throw new Error('No se encontró un serializador de cuaderno.');
    const uri = Uri.file(file);
    const previous = this.books.get(key);
    if (previous && (previous.owner !== owner || previous.notebook.uri.toString() !== uri.toString())) return false;
    let data;
    if (query.content !== undefined) data = parseBook(query.content);
    else {
      if (!(bytes instanceof Uint8Array) || bytes.length > bookLimits.raw) return false;
      const decoded = await this.bounded(key, token => registration.serializer.deserializeNotebook(bytes, token));
      data = fromNotebook(decoded);
    }
    if (this.serializers.get(id) !== registration || (this.registry.get(uri) && !previous)) return false;
    const content = encodeBook(data);
    if (previous) this.close(previous);
    const notebook = this.registry.open(owner, uri, type, toNotebook(data), async () => {
      const answer = await this.send(owner, { action: 'save', key, content: encodeBook(notebook.data()) });
      return answer?.ok === true;
    }, data.cells.map(cell => cell.id));
    notebook.isDirty = query.dirty === true;
    this.books.set(key, { owner, key, notebook, registration });
    return { content, transientOutputs: registration.options.transientOutputs === true };
  }

  private close(entry: BookEntry) {
    this.controllers.close(entry);
    this.books.delete(entry.key);
    this.pending.get(entry.key)?.cancel();
    this.editors.close(entry);
    this.registry.close(entry.notebook);
  }

  accept(owner: string, query: BookEvent) {
    return asExtension(owner, async () => {
      if (!Number.isSafeInteger(query?.key) || query.key < 1) return false;
      if (query.action === 'load') return this.load(owner, query);
      const entry = this.books.get(query.key);
      if (!entry) return false;
      if (query.action === 'renderer') return this.messaging.receive(owner, query.renderer, entry, query.message);
      if (query.action === 'controller' || query.action === 'run' || query.action === 'interrupt')
        return this.controllers.accept(owner, entry, query);
      if (entry.owner !== owner) return false;
      const { notebook, registration, key } = entry;
      switch (query.action) {
        case 'close': this.close(entry); break;
        case 'sync': return this.registry.sync(notebook, parseBook(query.content), query.dirty);
        case 'saved': this.registry.markSaved(notebook); break;
        case 'select': this.editors.select(entry, query.selected, query.visible); break;
        case 'serialize': {
          const version = notebook.version;
          const snapshot = persistentData(notebook.data(), registration.options);
          const data = await this.bounded(key, token => registration.serializer.serializeNotebook(toNotebook(snapshot), token));
          if (version !== notebook.version || notebook.isClosed || !(data instanceof Uint8Array) || data.length > bookLimits.raw)
            throw new Error('La versión o el contenido del cuaderno cambió durante el guardado.');
          return new Uint8Array(data);
        }
        default: return false;
      }
      return true;
    });
  }

  release(owner?: string) {
    this.messaging.release(owner);
    this.controllers.release(owner);
    this.editors.release(owner);
    for (const [key, item] of this.serializers) if (!owner || JSON.parse(key)[0] === owner) item.dispose();
    if (!owner) for (const cancel of this.pending.values()) cancel.cancel();
  }
}
