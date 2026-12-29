import { CancellationTokenSource } from '../vscode-api/primitives';
import { NotebookCellOutput, NotebookCellOutputItem } from '../vscode-api/notebook-types';
import type { Cell, NotebookRegistry } from '../notebook-registry';
import type { CellChange, ExecutionUpdate } from '../../extensions/domain/notebook-execution';
import type { BookEntry } from './host';
import type { Controller } from './controllers';

type Update = Extract<ExecutionUpdate, { action: 'execution' }>;
const list = <T>(input: T | readonly T[]): T[] => Array.isArray(input) ? [...input] : [input as T];

export class CellExecution {
  readonly source = new CancellationTokenSource();
  readonly token = this.source.token;
  executionOrder?: number;
  started = false;
  private startTime?: number;
  constructor(readonly cell: Cell, private batch: ExecutionBatch) {}

  start(time?: number) {
    if (this.started || !this.batch.owns(this)) throw new Error('La celda no está pendiente.');
    this.started = true;
    if (Number.isFinite(time)) this.startTime = time;
    this.batch.schedule();
  }

  end(success?: boolean, endTime?: number) {
    if (!this.batch.owns(this)) return;
    const timing = this.startTime !== undefined && Number.isFinite(endTime) && endTime! >= this.startTime
      ? { startTime: this.startTime, endTime: endTime! } : undefined;
    this.cell.executionSummary = {
      ...(typeof success === 'boolean' && { success }),
      ...(timing && { timing }),
      ...(Number.isSafeInteger(this.executionOrder) && this.executionOrder! >= 0 && { executionOrder: this.executionOrder }),
    };
    this.batch.complete(this);
    this.source.dispose();
  }

  private check(cell: Cell) {
    if (!this.started || !this.batch.owns(this) || !this.batch.cells.includes(cell))
      throw new Error('La celda no pertenece a una ejecución activa.');
  }

  private replace(cell: Cell, next: NotebookCellOutput[]) {
    this.check(cell);
    const previous = cell.outputs;
    cell.outputs = next;
    try { this.batch.changed(cell); }
    catch (error) { cell.outputs = previous; throw error; }
  }

  async clearOutput(cell = this.cell) { this.replace(cell, []); }
  async replaceOutput(value: NotebookCellOutput | readonly NotebookCellOutput[], cell = this.cell) {
    this.replace(cell, list(value));
  }
  async appendOutput(value: NotebookCellOutput | readonly NotebookCellOutput[], cell = this.cell) {
    this.replace(cell, [...cell.outputs, ...list(value)]);
  }
  private items(value: NotebookCellOutputItem | readonly NotebookCellOutputItem[], output: NotebookCellOutput, append: boolean) {
    const target = this.batch.cells.find(cell => cell.outputs.includes(output));
    if (!target) throw new Error('Esta salida ya no existe en la ejecución.');
    this.check(target);
    const previous = output.items;
    output.items = append ? [...previous, ...list(value)] : list(value);
    try { this.batch.changed(target); }
    catch (error) { output.items = previous; throw error; }
  }
  async replaceOutputItems(value: NotebookCellOutputItem | readonly NotebookCellOutputItem[], output: NotebookCellOutput) {
    this.items(value, output, false);
  }
  async appendOutputItems(value: NotebookCellOutputItem | readonly NotebookCellOutputItem[], output: NotebookCellOutput) {
    this.items(value, output, true);
  }
}

/** A run exists only after a user action. Merge output bursts and keep
 * at most one packet in flight, including while the extension is stopped. */
export class ExecutionBatch {
  private active = new Map<Cell, CellExecution>();
  private touched = new Set<Cell>();
  private updates = new Map<string, CellChange>();
  private returned = false;
  private ended = false;
  private timer?: NodeJS.Timeout;
  private timeout?: NodeJS.Timeout;
  private sending = false;
  private pending = false;
  private error?: string;
  private settle!: () => void;
  readonly done = new Promise<void>(resolve => { this.settle = resolve; });

  constructor(readonly entry: BookEntry, readonly controller: Controller, readonly cells: Cell[], readonly run: number,
    private registry: NotebookRegistry, private post: (payload: Update) => Promise<boolean>,
    private release: () => void) {}

  async execute() {
    if (this.ended) return;
    this.timeout = setTimeout(() => this.stop('El tiempo de ejecución se agotó.'), 300_000);
    try {
      await this.controller.executeHandler([...this.cells], this.entry.notebook, this.controller);
      this.returned = true;
      if (!this.active.size) this.finish(this.touched.size ? undefined : 'El controlador no inició la ejecución.');
    } catch (error) {
      this.stop(error instanceof Error ? error.message : 'No se pudo ejecutar la celda.');
    }
  }

  create(cell: Cell) {
    if (this.ended || this.active.has(cell) || !this.cells.includes(cell) || cell.index < 0 || cell.notebook.isClosed)
      throw new Error('Se requiere una celda solicitada y sin ejecución pendiente.');
    const execution = new CellExecution(cell, this);
    this.active.set(cell, execution);
    this.touched.add(cell);
    return execution;
  }
  owns(execution: CellExecution) { return this.active.get(execution.cell) === execution && !this.ended; }

  changed(cell: Cell) {
    // Bound the whole document before publishing an extension's output.
    const data = cell.notebook.data().cells[cell.index];
    if (!data || data.id !== cell.id) throw new Error('Cambió la celda de salida.');
    const { id, outputs, executionSummary } = data;
    this.updates.set(id, { id, outputs, executionSummary });
    this.registry.output(cell, !this.entry.registration.options.transientOutputs);
    this.schedule();
  }

  complete(execution: CellExecution) {
    this.active.delete(execution.cell);
    this.changed(execution.cell);
    if (this.returned && !this.active.size) this.finish();
  }

  private finish(reason?: string) {
    if (this.ended) return;
    this.ended = true;
    this.error = reason?.slice(0, 480);
    clearTimeout(this.timer);
    clearTimeout(this.timeout);
    this.pending = true;
    void this.flush();
  }

  stop(reason?: string) {
    if (this.ended) return;
    this.returned = false;
    for (const execution of [...this.active.values()]) {
      execution.source.cancel();
      if (this.owns(execution)) execution.end(undefined, Date.now());
    }
    this.finish(reason);
  }

  schedule() {
    if (this.ended) return;
    this.pending = true;
    if (!this.timer && !this.sending) this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, 32);
  }

  private async flush() {
    if (this.sending || !this.pending) return;
    this.pending = false;
    this.sending = true;
    const changes = [...this.updates.values()];
    this.updates.clear();
    const finished = this.ended;
    const running = [...this.active.values()].filter(task => task.started).map(task => task.cell.index);
    const accepted = await this.post({ action: 'execution', key: this.entry.key, run: this.run, running,
      changes, finished, error: this.error }).catch(() => false);
    this.sending = false;
    if (!accepted && !finished) this.stop('Se perdió la sesión del cuaderno.');
    if (finished) { this.release(); this.settle(); return; }
    if (this.pending) {
      if (this.ended) void this.flush();
      else this.schedule();
    }
  }
}
