import type { SecretRepository } from '../extension-secrets';
import { bookLimits } from '../../domain/notebook-data';
import { matchesNotebook, type NotebookDeclaration, type RendererDeclaration } from '../../domain/notebooks';
import type {
  BookChoice, BookEvent, BookModel, BookOpen, BookRequest, BookResult, BookUpdate, NotebookSnapshot,
} from '../../domain/notebook-protocol';
import { BookDocuments, decoded, type BookSession } from './documents';
import { NotebookRenderers, type OutputOptions } from './renderers';
import { NotebookRuns } from './execution';
import { NotebookHistory } from './history';
import { NotebookStorage, relativeFile, type BookAccess } from './storage';

export type NotebookOwner = {
  id: string; dir: string; main?: string | null; notebooks?: readonly NotebookDeclaration[];
  notebookRenderer?: readonly RendererDeclaration[]; activationEvents?: readonly string[];
};
export type NotebookOptions = BookAccess & OutputOptions & {
  workspace(): string | null;
  trusted(): boolean;
  client(): number | undefined;
  ready(client: number): string | undefined;
  changed(client: number): void;
  activate(owner: string, reason: string): Promise<void>;
  send(owner: string, event: BookEvent): Promise<unknown>;
  repository?: SecretRepository;
};
const failure = (message = 'Cuaderno no disponible.'): BookResult => ({ ok: false, error: message });
const report = (reason: unknown) => failure(reason instanceof Error ? reason.message.slice(0, 360) : undefined);
const success = (key: number): BookResult => ({ ok: true, key });

/** A file has at most one notebook document, owned by one window and
 * serializer. Host restarts keep the last acknowledged cells in main. */
export class NotebookService {
  private owners = new Map<string, NotebookOwner>();
  private books = new Map<number, BookSession>();
  private opening = new Map<string, Promise<BookResult>>();
  private resumes = new Set<number>();
  private generation = 0;
  private revision = 0;
  private next = 0;
  private reveal = 0;
  private history: NotebookHistory;
  private storage: NotebookStorage;
  private documents: BookDocuments;
  private runs: NotebookRuns;
  readonly outputs: NotebookRenderers;
  constructor(private options: NotebookOptions) {
    this.outputs = new NotebookRenderers(options, {
      current: book => this.current(book), changed: book => this.changed(book),
    });
    this.runs = new NotebookRuns(options, {
      owners: () => this.owners.values(), books: () => this.books.values(),
      current: book => this.current(book), changed: book => this.changed(book),
    });
    this.storage = new NotebookStorage(options);
    this.history = new NotebookHistory(options.repository);
    this.documents = new BookDocuments(this.storage, (book, event) => this.send(book, event), book => this.changed(book));
  }

  begin(records: NotebookOwner[], renderers = records) {
    this.outputs.begin(renderers);
    this.generation++;
    this.runs.reset();
    this.owners = new Map(records.map(record => [record.id, record]));
    this.opening.clear();
    this.resumes.clear();
    for (const book of this.books.values()) {
      if (!book.shown) { this.books.delete(book.model.key); continue; }
      book.model.renderers = [];
      book.model.online = false;
      book.conflict = undefined;
      book.queue = Promise.resolve();
      this.changed(book);
    }
  }

  release(owner: string) {
    this.owners.delete(owner);
    this.outputs.release(owner);
    this.runs.catalogChange(owner, []);
    for (const book of this.books.values()) {
      if (book.model.owner === owner) {
        this.outputs.dismiss(book);
        if (!book.shown) { this.books.delete(book.model.key); continue; }
        book.model.online = false;
        book.model.controller = undefined;
        book.model.controllers = [];
        book.model.run = undefined;
        book.model.notice = 'El proceso del cuaderno se detuvo. Reinicia las extensiones para continuar.';
        book.queue = Promise.resolve();
      } else if (!book.model.renderers.some(item => item.owner === owner)) continue;
      book.model.renderers = this.outputs.providers();
      this.changed(book);
    }
  }

  private live(client: number, root: string, generation = this.generation) {
    return generation === this.generation && this.options.trusted() &&
      root === this.options.workspace() && this.options.ready(client) === root;
  }

  private current(book: BookSession, generation = this.generation) {
    return this.books.get(book.model.key) === book && this.live(book.client, book.root, generation) &&
      this.owners.get(book.model.owner)?.dir === book.dir && book.model.online;
  }

  private async send(book: BookSession, event: BookEvent) {
    const generation = this.generation;
    if (!this.current(book)) throw new Error('Se interrumpió la sesión del cuaderno.');
    const answer = await this.options.send(book.model.owner, event);
    if (!this.current(book, generation)) throw new Error('Se interrumpió la sesión del cuaderno.');
    return answer;
  }

  private changed(book: BookSession) {
    this.outputs.reconcile(book);
    book.model.revision = ++this.revision;
    if (book.shown) this.options.changed(book.client);
  }

  snapshot(client: number): NotebookSnapshot {
    const root = this.options.ready(client);
    const books = [...this.books.values()].filter(book => book.client === client && book.root === root && book.shown);
    return { revision: this.revision, books: books.map(book => ({ ...book.model })) };
  }

  choices(client: number, file: string): BookChoice[] {
    const root = this.options.workspace();
    const relative = relativeFile(root, file);
    if (!root || !relative || !this.live(client, root)) return [];
    const result: BookChoice[] = [];
    for (const { id, notebooks } of this.owners.values()) {
      for (const book of notebooks ?? []) if (matchesNotebook(book, relative))
        result.push({ owner: id, viewType: book.type, displayName: book.displayName, priority: book.priority, notebook: true });
    }
    return result;
  }

  private show(book: BookSession, preserve = false) {
    if (!book.shown) {
      book.shown = true;
      this.history.bind(book.root, book.model.owner, book.dir).change(book.model.file, book.model.type);
    }
    if (!preserve) book.model.reveal = ++this.reveal;
    this.changed(book);
    return success(book.model.key);
  }

  async open(client: number, query: BookOpen, show = true): Promise<BookResult> {
    const root = this.options.workspace();
    const match = this.choices(client, query?.file).find(item => item.owner === query.owner && item.viewType === query.type);
    if (!match || !root) return failure('Se requiere un cuaderno compatible dentro de una carpeta de confianza.');
    const { file, type, owner } = query;
    const existing = this.opening.get(file);
    if (existing) {
      const result = await existing;
      if (!result.ok) return result;
    }
    const known = [...this.books.values()].find(book => book.model.file === file);
    if (known) {
      if (known.client !== client || known.model.owner !== owner || known.model.type !== type || !this.current(known))
        return failure('Este cuaderno ya está abierto en otra sesión.');
      return show ? this.show(known, query.preserve) : success(known.model.key);
    }
    if (this.books.size + this.opening.size >= bookLimits.documents) return failure('Hay demasiados cuadernos abiertos.');
    const record = this.owners.get(owner);
    if (!record) return failure();
    const generation = this.generation, key = ++this.next;
    const live = () => this.live(client, root, generation) && this.owners.get(owner) === record;
    const load = async () => {
      const revision = await this.storage.read({ root, file, owner });
      if (!live()) return failure();
      if (show) await this.options.activate(owner, 'onNotebook:' + type);
      if (!live()) return failure();
      const answer = await this.options.send(owner, { key, action: 'load', file, type, bytes: revision.bytes });
      if (!live()) {
        if (generation === this.generation) this.notifyClose(owner, key);
        return failure();
      }
      const { content, cells, transientOutputs } = decoded(answer);
      const model: BookModel = {
        key, file, type, owner, controllers: [], renderers: this.outputs.providers(), label: match.displayName, content, saved: content,
        online: true, dirty: false, selected: 0, transientOutputs, revision: 0, reveal: 0,
      };
      const book = { root, client, model, revision, visible: false, shown: false, cells, dir: record.dir, queue: Promise.resolve() };
      this.books.set(key, book);
      this.runs.available(book);
      return show ? this.show(book, query.preserve) : success(key);
    };
    const operation = load().catch(report);
    this.opening.set(file, operation);
    try { return await operation; }
    finally { if (this.opening.get(file) === operation) this.opening.delete(file); }
  }

  private notifyClose(owner: string, key: number) {
    void this.options.send(owner, { key, action: 'close' }).catch(() => {});
  }

  private close(book: BookSession, forget: boolean) {
    const { owner, key, file } = book.model;
    this.outputs.dismiss(book);
    this.books.delete(key);
    if (book.model.online) this.notifyClose(owner, key);
    if (forget && book.shown) this.history.bind(book.root, owner, book.dir).change(file);
    this.changed(book);
    return success(key);
  }

  detach(client: number) {
    for (const book of this.books.values()) {
      if (book.client !== client || !book.model.view) continue;
      this.outputs.dismiss(book);
      this.changed(book);
    }
  }

  disconnect(client: number, keepRoot?: string) {
    for (const book of this.books.values()) if (book.client === client && book.root !== keepRoot)
      this.close(book, false);
  }

  async restore(client: number) {
    const root = this.options.workspace(), generation = this.generation;
    if (!root || !this.live(client, root)) return;
    for (const { id: owner, dir, notebooks } of this.owners.values()) {
      if (!notebooks?.length) continue;
      for (const { file, type } of this.history.bind(root, owner, dir).all()) {
        if (!this.live(client, root, generation)) return;
        if (!this.choices(client, file).some(item => item.owner === owner && item.viewType === type)) continue;
        const book = [...this.books.values()].find(item => item.model.file === file);
        if (!book) { await this.open(client, { owner, type, file, preserve: true }); continue; }
        const { model } = book;
        if (book.client !== client || book.dir !== dir || model.owner !== owner || model.type !== type ||
          model.online || this.resumes.has(model.key)) continue;
        this.resumes.add(model.key);
        const active = () => this.live(client, root, generation) && this.owners.has(model.owner) &&
          this.books.get(model.key) === book;
        try {
          await this.options.activate(owner, 'onNotebook:' + type);
          if (!active()) return;
          const answer = await this.options.send(owner, {
            action: 'load', key: model.key, file, type, content: model.content, dirty: model.dirty,
          });
          if (!active()) return;
          model.transientOutputs = decoded(answer).transientOutputs;
          model.renderers = this.outputs.providers();
          model.online = true;
          this.runs.available(book);
          this.changed(book);
          await this.documents.select(book, model.selected, book.visible);
        } catch { /* Preserve edits for the next successful restart. */ }
        finally { this.resumes.delete(model.key); }
      }
    }
    this.options.changed(client);
  }

  async update(owner: string, update: BookUpdate): Promise<BookResult> {
    if (!this.owners.has(owner)) return failure();
    if (update?.action === 'post') return this.outputs.post(owner, update) ? success(0) : failure();
    if (update?.action === 'controllers')
      return this.runs.catalogChange(owner, update.entries) ? success(0) : failure();
    if (update?.action === 'open') {
      const client = this.options.client();
      if (!client) return failure();
      const match = this.choices(client, update.file).find(choice => choice.owner === owner);
      if (match) return this.open(client, { file: update.file, owner, type: match.viewType }, false);
      return failure();
    }
    const book = this.books.get(update?.key);
    if (update?.action === 'execution')
      return book && this.runs.update(owner, book, update) ? success(book.model.key) : failure();
    if (!book || owner !== book.model.owner || !this.current(book)) return failure();
    if (update.action === 'show') return this.show(book, update.preserve === true);
    if (update.action !== 'save' && update.action !== 'select') return failure();
    return this.request(book.client, update, true);
  }

  async request(client: number, query: BookRequest, fromHost = false): Promise<BookResult> {
    const book = this.books.get(query?.key);
    if (!book || book.client !== client || (!book.shown && !fromHost)) return failure();
    const generation = this.generation;
    const current = () => this.current(book, generation);
    const apply = async (): Promise<BookResult> => {
      const { model } = book;
      if (this.books.get(model.key) !== book) return failure();
      if (query.action === 'close') return this.close(book, true);
      if (!current()) return failure('El cuaderno está desconectado.');
      if (model.run && ['edit', 'save', 'reload', 'controller', 'run'].includes(query.action))
        return failure('Espera a que termine la ejecución o detén el cuaderno.');
      switch (query.action) {
        case 'render': case 'dismiss':
          await this.outputs.request(book, query);
          break;
        case 'controller': case 'interrupt':
          await this.runs.request(book, query);
          break;
        case 'run':
        case 'save':
        case 'edit':
          if (fromHost && query.content !== model.content) return failure('El documento cambió.');
          await this.documents.edit(book, query.content);
          if (query.action === 'save') return this.documents.save(book, current, query.overwrite, fromHost);
          if (query.action === 'run') {
            this.outputs.dismiss(book);
            this.changed(book);
            await this.storage.check({ root: book.root, file: model.file, owner: model.owner }, book.revision.target);
            if (!current()) return failure();
            await this.runs.request(book, query);
          }
          if (typeof query.editId === 'string' && /^[a-z0-9-]{1,64}$/.test(query.editId)) {
            model.editId = query.editId;
            this.changed(book);
          }
          break;
        case 'reload':
          await this.documents.reload(book, query.conflict);
          model.controller = undefined;
          model.notice = undefined;
          this.changed(book);
          break;
        case 'select': await this.documents.select(book, query.index, book.visible); break;
        case 'show': case 'hide':
          if (query.action === 'hide' && model.view) { this.outputs.dismiss(book); this.changed(book); }
          await this.documents.select(book, model.selected, query.action === 'show');
          break;
        default: return failure();
      }
      return { ok: true, key: model.key, content: model.content };
    };
    const result = book.queue.then(apply).catch(report);
    book.queue = result;
    return result;
  }
}
