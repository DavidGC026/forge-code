export const NotebookCellKind = Object.freeze({ Markup: 1, Code: 2 });
export const NotebookControllerAffinity = Object.freeze({ Default: 1, Preferred: 2 });
export const NotebookCellExecutionState = Object.freeze({ Idle: 1, Pending: 2, Executing: 3 });

type Metadata = Record<string, unknown>;
export class NotebookCellOutputItem {
  constructor(public data: Uint8Array, public mime: string) {}
  static text(value: string, mime = 'text/plain') {
    return new NotebookCellOutputItem(new TextEncoder().encode(value), mime);
  }
  static json(value: unknown, mime = 'application/json') { return this.text(JSON.stringify(value), mime); }
  static stdout(text: string) { return this.text(text, 'application/vnd.code.notebook.stdout'); }
  static stderr(text: string) { return this.text(text, 'application/vnd.code.notebook.stderr'); }
  static error(error: Error) {
    return this.json({ name: error.name, message: error.message, stack: error.stack }, 'application/vnd.code.notebook.error');
  }
}
export class NotebookCellOutput {
  constructor(public items: NotebookCellOutputItem[], public metadata?: Metadata) {}
}
export class NotebookCellData {
  outputs?: NotebookCellOutput[];
  metadata?: Metadata;
  executionSummary?: { executionOrder?: number; success?: boolean; timing?: { startTime: number; endTime: number } };
  constructor(public kind: number, public value: string, public languageId: string) {}
}
export class NotebookData {
  metadata?: Metadata;
  constructor(public cells: NotebookCellData[]) {}
}
export class NotebookRange {
  readonly start: number;
  readonly end: number;
  constructor(start: number, end: number) {
    if (![start, end].every(n => Number.isSafeInteger(n) && n >= 0)) throw new RangeError('Índice de celda inválido.');
    this.start = Math.min(start, end);
    this.end = Math.max(start, end);
  }
  get isEmpty() { return this.start === this.end; }
  with(change: { start?: number; end?: number }) {
    return new NotebookRange(change.start ?? this.start, change.end ?? this.end);
  }
}
