import type { FeaturePorts } from '../feature-ports';
import type { Cell, HostNotebook, NotebookRegistry } from '../notebook-registry';
import { asExtension } from '../owner';
import { EventEmitter } from '../vscode-api/primitives';
import { readController, type ExecutionEvent, type ExecutionUpdate } from '../../extensions/domain/notebook-execution';
import type { BookResult } from '../../extensions/domain/notebook-protocol';
import { viewTitle, viewType } from '../../extensions/domain/webviews';
import { ExecutionBatch } from './execution';
import type { BookEntry } from './host';

const defer = typeof setImmediate === 'function' ? setImmediate : setTimeout;

type Handler = (cells: Cell[], notebook: HostNotebook, controller: Controller) => void | PromiseLike<void>;
type Context = { notebook: HostNotebook; selected: boolean };

export class Controller {
  private selected = new EventEmitter<Context>();
  readonly onDidChangeSelectedNotebooks = this.selected.event;
  private affinities = new WeakMap<HostNotebook, number>();
  private languages?: string[];
  private subtitle?: string;
  private order?: boolean;
  detail?: string;
  interruptHandler?: (notebook: HostNotebook) => void | PromiseLike<void>;
  constructor(readonly owner: string, readonly id: string, readonly notebookType: string, private title: string,
    public executeHandler: Handler, private host: HostControllers) {}
  get label() { return this.title; }
  set label(value: string) { if (viewTitle(value)) { this.title = viewTitle(value); this.host.changed(this.owner); } }
  get description() { return this.subtitle; }
  set description(value: string | undefined) { this.subtitle = viewTitle(value); this.host.changed(this.owner); }
  get supportedLanguages() { return this.languages; }
  set supportedLanguages(value: string[] | undefined) {
    if (value && (!Array.isArray(value) || value.length > 128 ||
      !value.every(item => typeof item === 'string' && /^[\w.+#-]{1,96}$/.test(item))))
      throw new TypeError('Lista de lenguajes inválida.');
    this.languages = value?.slice();
    this.host.changed(this.owner);
  }
  get supportsExecutionOrder() { return this.order; }
  set supportsExecutionOrder(value: boolean | undefined) { this.order = value === true; this.host.changed(this.owner); }

  updateNotebookAffinity(notebook: HostNotebook, affinity: number) {
    if (notebook?.notebookType !== this.notebookType || notebook.isClosed || ![1, 2].includes(affinity)) return;
    this.affinities.set(notebook, affinity);
    this.host.changed(this.owner);
  }
  info(books: BookEntry[]) {
    return readController({ id: this.id, type: this.notebookType, label: this.label, description: this.description,
      languages: this.languages ?? [], order: this.order === true,
      preferred: books.filter(book => this.affinities.get(book.notebook) === 2).map(book => book.key) });
  }
  select(notebook: HostNotebook, selected: boolean) {
    asExtension(this.owner, () => this.selected.fire({ notebook, selected }));
  }
  createNotebookCellExecution(cell: Cell) { return this.host.create(this, cell); }
  dispose() {
    this.host.remove(this);
    this.selected.dispose();
  }
}

export class HostControllers {
  private all = new Set<Controller>();
  private selected = new Map<number, Controller>();
  private running = new Map<number, ExecutionBatch>();
  private pending = new Set<string>();
  constructor(private ports: FeaturePorts, private registry: NotebookRegistry,
    private books: Map<number, BookEntry>) {}

  api(owner: string) {
    return {
      createNotebookController: (id: string, type: string, label: string, handler?: Handler) => {
        if (!viewType(id) || !viewType(type) || !viewTitle(label) || (handler && typeof handler !== 'function') ||
          this.all.size >= 256 || [...this.all].some(item => item.owner === owner && item.id === id))
          throw new TypeError('El controlador debe tener tipo, nombre e identificador único.');
        const controller = new Controller(owner, id, type, viewTitle(label), handler ?? (() => {}), this);
        this.all.add(controller);
        this.changed(owner);
        return controller;
      },
    };
  }

  private async publish(owner: string, update: ExecutionUpdate) {
    const result = await this.ports.send(owner, 'notebooks', update) as BookResult;
    return result?.ok === true;
  }
  changed(owner: string) {
    if (this.pending.has(owner)) return;
    this.pending.add(owner);
    defer(() => {
      if (!this.pending.delete(owner)) return;
      const entries = [...this.all].filter(item => item.owner === owner)
        .flatMap(item => item.info([...this.books.values()]) ?? []);
      void this.publish(owner, { action: 'controllers', entries }).catch(() => {});
    });
  }

  create(controller: Controller, cell: Cell) {
    const batch = [...this.running.values()].find(task =>
      task.controller === controller && task.entry.notebook === cell?.notebook);
    if (!batch) throw new Error('Primero ejecuta la celda desde el editor.');
    return batch.create(cell);
  }

  accept(owner: string, entry: BookEntry, query: ExecutionEvent) {
    const { key, notebook } = entry;
    const current = this.running.get(key);
    if (query.action === 'interrupt') {
      if (!current || current.run !== query.run || current.controller.owner !== owner) return false;
      try { void Promise.resolve(current.controller.interruptHandler?.(notebook)).catch(() => {}); }
      catch { /* Tokens are still cancelled if interruptHandler fails. */ }
      current.stop();
      return current.done.then(() => true);
    }
    const controller = [...this.all].find(item =>
      item.owner === owner && item.id === query.id && item.notebookType === notebook.notebookType);
    if (!controller || current) return false;
    const previous = this.selected.get(key);
    if (query.action === 'controller') {
      if (controller !== previous) {
        previous?.select(notebook, false);
        this.selected.set(key, controller);
        controller.select(notebook, true);
      }
      return this.all.has(controller);
    }
    if (query.action !== 'run' || controller !== previous || !Number.isSafeInteger(query.run) ||
      !Array.isArray(query.cells) || !query.cells.length || query.cells.length > notebook.cellCount ||
      new Set(query.cells).size !== query.cells.length) return false;
    const cells = query.cells.map(index => notebook.cellAt(index));
    if (cells.some(cell => cell.kind !== 2 || (controller.supportedLanguages?.length &&
        !controller.supportedLanguages.includes(cell.document.languageId)))) return false;
    const batch = new ExecutionBatch(entry, controller, cells, query.run, this.registry,
      data => this.publish(owner, data), () => { if (this.running.get(key) === batch) this.running.delete(key); });
    this.running.set(key, batch);
    defer(() => { void asExtension(owner, () => batch.execute()); });
    return true;
  }

  close(entry: BookEntry) {
    const { key, notebook } = entry;
    this.running.get(key)?.stop();
    this.running.delete(key);
    this.selected.get(key)?.select(notebook, false);
    this.selected.delete(key);
  }
  remove(controller: Controller) {
    if (!this.all.delete(controller)) return;
    for (const [key, item] of this.selected) {
      const book = this.books.get(key);
      if (controller === item && book) this.close(book);
    }
    this.changed(controller.owner);
  }
  release(owner?: string) {
    for (const controller of this.all) if (!owner || controller.owner === owner) controller.dispose();
    if (!owner) this.pending.clear();
  }
}
