import { encodeBook, parseBook } from '../../domain/notebook-data';
import { readController, supportsCode, type ExecutionRequest, type ExecutionUpdate,
  type Kernel, type ControllerInfo } from '../../domain/notebook-execution';
import type { BookModel } from '../../domain/notebook-protocol';
import type { NotebookOwner, NotebookOptions } from './service';
import { isDirty, type BookSession } from './documents';

type Context = {
  owners(): Iterable<NotebookOwner>;
  books(): Iterable<BookSession>;
  current(book: BookSession): boolean;
  changed(book: BookSession): void;
};

/** The notebook serializer and the selected controller may belong to
 * different extensions. Accepted output is bound to both book and run. */
export class NotebookRuns {
  private catalog = new Map<string, ControllerInfo[]>();
  private next = 0;
  constructor(private options: NotebookOptions, private context: Context) {}

  reset() {
    this.catalog.clear();
    for (const { model } of this.context.books()) {
      model.controllers = [];
      model.controller = undefined;
      if (model.run) model.notice = 'La ejecución se detuvo al cambiar la sesión.';
      model.run = undefined;
    }
  }

  available(book: BookSession) {
    this.refresh(book);
    const { owner, type } = book.model;
    const event = 'onNotebook:' + type;
    for (const record of this.context.owners()) {
      if (record.id === owner || !record.activationEvents?.includes(event)) continue;
      void this.options.activate(record.id, event).catch(() => {});
    }
  }

  private refresh(book: BookSession) {
    const { model } = book;
    const controllers: Kernel[] = [];
    for (const [owner, entries] of this.catalog) for (const item of entries) {
      if (item.type !== model.type) continue;
      controllers.push({ ...item, preferred: item.preferred.includes(model.key),
        owner, token: JSON.stringify([owner, item.id]) });
    }
    controllers.sort((a, b) => Number(b.preferred) - Number(a.preferred) ||
      a.label.localeCompare(b.label) || a.token.localeCompare(b.token));
    if (JSON.stringify(model.controllers) === JSON.stringify(controllers)) return;
    model.controllers = controllers;
    if (!controllers.some(entry => entry.token === model.controller)) {
      model.controller = undefined;
      if (model.run) model.notice = 'El controlador dejó de estar disponible.';
      model.run = undefined;
    }
    this.context.changed(book);
  }

  catalogChange(owner: string, raw: ControllerInfo[]) {
    if (!this.options.trusted() || !Array.isArray(raw) || raw.length > 256) return false;
    const entries: ControllerInfo[] = [];
    for (const candidate of raw) {
      const value = readController(candidate);
      if (!value || entries.some(entry => entry.id === value.id)) return false;
      entries.push(value);
    }
    if (entries.length) this.catalog.set(owner, entries);
    else this.catalog.delete(owner);
    for (const book of this.context.books()) if (this.context.current(book)) this.refresh(book);
    return true;
  }

  private controller(model: BookModel, token: string) {
    const controller = model.controllers.find(item => item.token === token);
    if (!controller) throw new Error('Selecciona un controlador de cuaderno disponible.');
    return controller;
  }

  async request(book: BookSession, query: ExecutionRequest) {
    const { model } = book;
    const { key } = model;
    if (query.action === 'interrupt') {
      const run = model.run;
      if (!run) return;
      const controller = this.controller(model, run.kernel);
      await this.options.send(controller.owner, { key, action: 'interrupt', run: run.id });
      if (model.run === run) {
        model.run = undefined;
        this.context.changed(book);
      }
      return;
    }
    const controller = this.controller(model, query.kernel);
    if (model.run) throw new Error('El cuaderno ya tiene una ejecución en curso.');
    if (model.controller !== controller.token) {
      const confirmed = await this.options.send(controller.owner, { key, action: 'controller', id: controller.id });
      if (!confirmed || !this.context.current(book) || !model.controllers.some(item => item.token === controller.token))
        throw new Error('No se pudo seleccionar ese controlador.');
      model.controller = controller.token;
      model.notice = undefined;
      this.context.changed(book);
    }
    if (query.action !== 'run') return;
    const cells = parseBook(model.content).cells.flatMap((cell, i) =>
      (query.index === undefined || i === query.index) && supportsCode(controller, cell) ? [i] : []);
    if (!cells.length) throw new Error('El controlador no admite el lenguaje de las celdas seleccionadas.');
    const run = { id: ++this.next, cells, running: [], kernel: controller.token };
    model.run = run;
    model.notice = undefined;
    this.context.changed(book);
    try {
      const started = await this.options.send(controller.owner, { key, action: 'run', id: controller.id, run: run.id, cells });
      if (!started) throw new Error('No se pudo iniciar la ejecución.');
    } catch (error) {
      if (model.run === run) { model.run = undefined; this.context.changed(book); }
      throw error;
    }
  }

  update(owner: string, book: BookSession, change: Extract<ExecutionUpdate, { action: 'execution' }>) {
    const { model } = book;
    const run = model.run;
    if (!run || run.id !== change.run || !this.context.current(book) ||
        model.controllers.find(item => item.token === run.kernel)?.owner !== owner) return false;
    try {
      if (!Array.isArray(change.changes) || !Array.isArray(change.running) ||
          change.changes.length > run.cells.length || change.running.length > run.cells.length ||
          !change.running.every(index => run.cells.includes(index))) throw new Error();
      const data = parseBook(model.content);
      const allowed = new Map(run.cells.map(index => [data.cells[index].id, data.cells[index]]));
      for (const patch of change.changes) {
        const cell = allowed.get(patch?.id);
        if (!cell) throw new Error();
        allowed.delete(patch.id);
        cell.outputs = patch.outputs;
        cell.executionSummary = patch.executionSummary;
      }
      const content = encodeBook(data);
      model.dirty = isDirty(model, content);
      model.content = content;
      model.run = change.finished === true ? undefined : { ...run, running: [...new Set(change.running)] };
      model.notice = typeof change.error === 'string' ? change.error.slice(0, 480) : undefined;
      this.context.changed(book);
      return true;
    } catch {
      model.run = undefined;
      model.notice = 'Se descartó una salida no válida del controlador.';
      this.context.changed(book);
      return false;
    }
  }
}
