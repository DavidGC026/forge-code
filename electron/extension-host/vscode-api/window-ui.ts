import { contextPair } from '../../extensions/domain/extension-context-keys';
import { CancellationError, CancellationTokenSource, type CancellationToken } from './primitives';
import { HostStatusBar, type StatusPorts } from './status-bar';
import { createQuickInput } from './quick-input';
import { makeOutputChannel } from './output-channel';
import { UI_PICK_LIMIT, type Choice, type UiHostEvent, type UiOperation } from '../../extensions/domain/workbench-ui';

type Request = (message: UiOperation) => Promise<unknown>;
type PickItem = string | (Omit<Choice, 'separator'> & { kind?: number });
type PickOptions<T> = {
  title?: string; placeHolder?: string; canPickMany?: boolean;
  matchOnDescription?: boolean; matchOnDetail?: boolean; onDidSelectItem?: (item: T) => void;
};
type Validation = string | { message: string; severity: number } | undefined | null;
type InputOptions = {
  title?: string; prompt?: string; placeHolder?: string; value?: string; password?: boolean;
  valueSelection?: [number, number]; validateInput?: (value: string) => Validation | PromiseLike<Validation>;
};
type ProgressReport = { message?: string; increment?: number };
type ProgressOptions = { title?: string; cancellable?: boolean; location: number | { viewId: string } };

function toChoice(item: PickItem): Choice {
  if (typeof item === 'string') return { label: item };
  if (!item || typeof item.label !== 'string') throw new TypeError('Se esperaba un elemento con etiqueta.');
  return {
    label: item.label, detail: item.detail, description: item.description,
    picked: item.picked, separator: item.kind === -1, alwaysShow: item.alwaysShow,
  };
}

/** Functions, arbitrary item data and tokens stay with the extension.
 * The renderer returns indices, never a replacement for a caller's object. */
export class HostWindowUi {
  private next = 1;
  private readonly callbacks = new Map<number, (event: UiHostEvent) => unknown>();
  private readonly cleanup = new Map<number, () => void>();
  private active = true;
  private used = false;

  readonly status: HostStatusBar;

  constructor(private readonly request: Request, private readonly warn: (reason: string) => void,
    status?: StatusPorts) {
    this.status = new HostStatusBar(() => {
      const id = this.allocate();
      return {
        id,
        bind: (dispose, run) => {
          this.cleanup.set(id, dispose);
          this.callbacks.set(id, event => event.event === 'run' && run(event.stamp));
        },
        release: () => {
          this.cleanup.delete(id);
          this.callbacks.delete(id);
        },
      };
    }, message => this.send(message), status ?? {
      owner: '', execute: async () => { throw new Error('No hay comandos disponibles.'); },
    });
  }

  async setContext(name: unknown, raw: unknown) {
    if (!this.active) throw new CancellationError();
    const [key, value] = contextPair(name, raw);
    this.used = true;
    await this.request({ op: 'context', key, value });
  }

  resume() { this.active = true; }
  private allocate() {
    if (!this.active) throw new CancellationError();
    if (this.cleanup.size >= 64) throw new Error('Demasiados controles abiertos.');
    this.used = true;
    return this.next++;
  }
  private send = (message: UiOperation) => {
    if (!this.active) return;
    void this.request(message).catch(() => this.warn('No se pudo actualizar la interfaz de la extensión.'));
  };

  accept(event: UiHostEvent) {
    if (!event || !Number.isSafeInteger(event.id)) return;
    return this.callbacks.get(event.id)?.(event);
  }

  createOutputChannel = (name: string, languageOrOptions?: string | { log: true }) => {
    const id = this.allocate();
    const channel = makeOutputChannel(id, name, typeof languageOrOptions === 'object' && !!languageOrOptions?.log,
      this.send, () => { this.cleanup.delete(id); this.send({ op: 'dispose', id }); });
    this.cleanup.set(id, channel.dispose);
    return channel;
  };

  private async interact<T>(
    run: (id: number, cancelled: Promise<undefined>) => Promise<T | undefined>,
    token?: CancellationToken,
  ): Promise<T | undefined> {
    if (token?.isCancellationRequested) return undefined;
    const id = this.allocate();
    let cancel!: () => void;
    const cancelled = new Promise<undefined>(resolve => {
      cancel = () => {
        if (!this.cleanup.delete(id)) return;
        this.send({ op: 'dispose', id });
        resolve(undefined);
      };
    });
    this.cleanup.set(id, cancel);
    const subscription = token?.onCancellationRequested(cancel);
    try {
      return await Promise.race([cancelled, run(id, cancelled)]);
    } finally {
      subscription?.dispose();
      this.callbacks.delete(id);
      this.cleanup.delete(id);
    }
  }

  private visibleQuick?: () => void;

  createQuickPick = () => this.quick('pick');
  createInputBox = () => this.quick('input');

  private quick(type: 'input' | 'pick') {
    const id = this.allocate();
    const { api, accept } = createQuickInput(type, id, {
      request: this.request, warn: this.warn,
      focus: hide => {
        const previous = this.visibleQuick;
        this.visibleQuick = hide;
        previous?.();
      },
      blur: hide => { if (hide === this.visibleQuick) this.visibleQuick = undefined; },
      release: () => {
        this.cleanup.delete(id);
        this.callbacks.delete(id);
      },
    });
    this.cleanup.set(id, api.dispose);
    this.callbacks.set(id, accept);
    return api;
  }

  showQuickPick = async <T extends PickItem>(
    itemsOrPromise: readonly T[] | PromiseLike<readonly T[]>,
    options: PickOptions<T> = {}, token?: CancellationToken,
  ) => this.interact<T | T[]>(async (id, cancelled) => {
    const items = await Promise.race([itemsOrPromise, cancelled]);
    if (!items || !this.cleanup.has(id)) return;
    if (items.length > UI_PICK_LIMIT) throw new RangeError('Demasiadas opciones.');
    const choices = items.map(toChoice);
    if (options.onDidSelectItem) {
      this.callbacks.set(id, event => {
        if (event.event === 'focus' && choices[event.index] && !choices[event.index].separator) {
          options.onDidSelectItem?.(items[event.index]);
        }
      });
    }
    const result = await this.request({ op: 'question', id, question: {
      type: 'pick', title: options.title, placeholder: options.placeHolder,
      items: choices, many: !!options.canPickMany, trackFocus: !!options.onDidSelectItem,
      description: !!options.matchOnDescription, detail: !!options.matchOnDetail,
    } });
    if (!Array.isArray(result) || result.some(i => !Number.isInteger(i) || !choices[i] || choices[i].separator)) return;
    return options.canPickMany ? result.map(i => items[i]) : items[result[0]];
  }, token);

  showInputBox = (options: InputOptions = {}, token?: CancellationToken) =>
    this.interact(async id => {
      this.callbacks.set(id, async event => {
        if (event.event !== 'validate' || !options.validateInput) return null;
        const result = await options.validateInput(event.value);
        if (!result) return null;
        return typeof result === 'string' ? { message: result, severity: 3 }
          : { message: result.message, severity: result.severity };
      });
      const result = await this.request({ op: 'question', id, question: {
        type: 'input', title: options.title, placeholder: options.placeHolder,
        prompt: options.prompt, value: options.value ?? '', password: !!options.password,
        selection: options.valueSelection, validate: !!options.validateInput,
      } });
      return typeof result === 'string' ? result : undefined;
    }, token);

  withProgress = async <T>(
    options: ProgressOptions, task: (progress: { report: (value: ProgressReport) => void }, token: CancellationToken) => PromiseLike<T> | T,
  ): Promise<T> => {
    const id = this.allocate();
    const source = new CancellationTokenSource();
    const cancellable = !!options.cancellable;
    this.cleanup.set(id, () => source.cancel());
    this.callbacks.set(id, e => { if (e.event === 'cancel' && cancellable) source.cancel(); });
    let queued = false;
    let report: ProgressReport = {};
    try {
      await this.request({ op: 'progress.start', id, title: options.title ?? '', cancellable });
      if (!this.cleanup.has(id)) throw new CancellationError();
      return await task({ report: update => {
        if (!this.cleanup.has(id)) return;
        if (typeof update.message === 'string') report.message = update.message;
        if (Number.isFinite(update.increment)) report.increment = (report.increment ?? 0) + (update.increment ?? 0);
        if (!queued) {
          queued = true;
          queueMicrotask(() => {
            if (this.cleanup.has(id)) this.send({ op: 'progress.report', id, ...report });
            report = {};
            queued = false;
          });
        }
      } }, source.token);
    } finally {
      this.callbacks.delete(id);
      this.cleanup.delete(id);
      source.dispose();
      this.send({ op: 'dispose', id });
    }
  };

  readonly clipboard = {
    readText: async () => {
      const result = await this.interact(id => this.request({ op: 'clipboard', id, operation: 'read' }));
      if (typeof result !== 'string') throw new CancellationError();
      return result;
    },
    writeText: async (text: string) => {
      const result = await this.interact(id => this.request({ op: 'clipboard', id, operation: 'write', text }));
      if (result !== true) throw new CancellationError();
    },
  };

  async dispose() {
    if (!this.active) return;
    this.active = false;
    for (const release of [...this.cleanup.values()]) release();
    this.cleanup.clear();
    this.callbacks.clear();
    if (!this.used) return;
    this.used = false;
    await this.request({ op: 'reset' }).catch(() => undefined);
  }
}
