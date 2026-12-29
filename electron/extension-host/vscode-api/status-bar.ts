import type { StatusContent, UiOperation } from '../../extensions/domain/workbench-ui';
import type { EditorRegistry } from '../editor-registry';
import type { MarkdownString } from './language-types';
import { Disposable } from './primitives';
import { match, type Selector } from './selectors';

export class ThemeColor { constructor(readonly id: string) {} }
export class ThemeIcon {
  static readonly File = new ThemeIcon('file');
  static readonly Folder = new ThemeIcon('folder');
  constructor(readonly id: string, readonly color?: ThemeColor) {}
}

export type StatusPorts = {
  owner: string;
  execute: (id: string, ...args: unknown[]) => Promise<unknown>;
  editors?: EditorRegistry;
};

type Command = string | { command: string; title?: string; arguments?: unknown[] };
type Common = {
  readonly id: string;
  name?: string;
  text: string;
  accessibilityInformation?: { label: string };
  command?: Command;
  dispose(): void;
};
type Item = Common & {
  readonly alignment: number;
  readonly priority?: number;
  tooltip?: string | MarkdownString;
  color?: string | ThemeColor;
  backgroundColor?: ThemeColor;
  show(): void;
  hide(): void;
};
type LanguageItem = Common & {
  selector: Selector;
  detail?: string;
  severity: number;
  busy: boolean;
};
type Send = (op: UiOperation) => void;
type Control = {
  id: number;
  bind(dispose: () => void, run: (stamp: number) => Promise<boolean>): void;
  release(): void;
};
const short = (s?: string, length = 2048) => typeof s === 'string' ? s.slice(0, length) : undefined;

function observe<T extends object>(item: T, change: () => void) {
  return new Proxy(item, {
    set(target, key, value) {
      if (['id', 'priority', 'alignment', 'show', 'hide', 'dispose'].includes(String(key))) return false;
      if (Reflect.get(target, key) === value) return true;
      const ok = Reflect.set(target, key, value);
      if (ok) change();
      return ok;
    },
  });
}

export class HostStatusBar {
  private messages: { text: string; release: () => void }[] = [];
  private messageItem?: Item;
  constructor(private readonly allocate: () => Control, private readonly send: Send,
    private readonly ports: StatusPorts) {}

  createStatusBarItem = (idOrAlignment?: string | number, alignmentOrPriority?: number, explicitPriority?: number) => {
    const named = typeof idOrAlignment === 'string';
    return this.create(named ? idOrAlignment : this.ports.owner,
      (named ? alignmentOrPriority : idOrAlignment) ?? 1, named ? explicitPriority : alignmentOrPriority);
  };

  private create(itemId: string, alignment: number, priority?: number, onDispose?: () => void,
    language?: () => StatusContent['language']): Item {
    const control = this.allocate();
    let disposed = false;
    let visible = false;
    let queued = false;
    let stamp = 0;
    const schedule = () => {
      if (disposed || !visible) return;
      stamp++;
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (disposed || !visible) return;
        const content: StatusContent = {
          ...(language && { language: language() }),
          stamp, itemId: itemId.slice(0, 256), right: alignment === 2,
          priority: Number.isFinite(priority) ? priority! : 0,
          label: short(item.text, 512) ?? '', title: short(item.name),
          tooltip: short(typeof item.tooltip === 'string' ? item.tooltip : item.tooltip?.value),
          accessibility: short(item.accessibilityInformation?.label), actionable: !!item.command,
          color: short(typeof item.color === 'string' ? item.color : item.color?.id),
          background: short(item.backgroundColor?.id),
        };
        this.send({ op: 'status', id: control.id, item: content });
      });
    };
    const item: Item = observe<Item>({
      id: itemId, alignment, priority, text: '',
      show: () => { if (!disposed && !visible) { visible = true; schedule(); } },
      hide: () => {
        if (!visible) return;
        visible = false;
        this.send({ op: 'dispose', id: control.id });
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        item.hide();
        control.release();
        onDispose?.();
      },
    }, schedule);
    control.bind(item.dispose, async ticket => {
      const command = item.command;
      if (!command || ticket !== stamp || disposed || !visible) return false;
      if (typeof command === 'string') await this.ports.execute(command);
      else await this.ports.execute(command.command, ...command.arguments ?? []);
      return true;
    });
    return item;
  }

  createLanguageStatusItem = (id: string, selector: Selector): LanguageItem => {
    const editors = this.ports.editors;
    const status = this.create(id, 2, 0, () => listener?.dispose(),
      () => ({ severity: item.severity, busy: item.busy }));
    const refresh = () => {
      const doc = editors?.activeTextEditor?.document;
      if (!doc || !match(item.selector, doc) || !item.text) { status.hide(); return; }
      const prefix = item.busy ? '$(loading~spin) ' : item.severity === 2 ? '$(error) '
        : item.severity === 1 ? '$(warning) ' : '';
      status.text = prefix + item.text;
      status.name = item.name;
      status.tooltip = item.detail;
      status.command = item.command;
      status.accessibilityInformation = item.accessibilityInformation;
      status.show();
    };
    const item: LanguageItem = observe<LanguageItem>({
      id, selector, text: '', severity: 0, busy: false, dispose: status.dispose,
    }, refresh);
    const listener = editors?.onDidChangeActiveTextEditor(refresh);
    return item;
  };

  setStatusBarMessage = (text: string, until?: number | PromiseLike<unknown>) => {
    if (this.messages.length >= 64) throw new RangeError('Demasiados mensajes de estado.');
    this.messageItem ??= this.create(this.ports.owner + '.message', 1, -1000, () => {
      this.messageItem = undefined;
      this.messages.splice(0).forEach(entry => entry.release());
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handle = new Disposable(() => {
      clearTimeout(timer);
      const index = this.messages.indexOf(entry);
      if (index === -1) return;
      this.messages.splice(index, 1);
      if (this.messages.length && this.messageItem) this.messageItem.text = this.messages[this.messages.length - 1].text;
      else this.messageItem?.dispose();
    });
    const entry = { text, release: () => handle.dispose() };
    this.messages.push(entry);
    this.messageItem.text = text;
    this.messageItem.show();
    if (typeof until === 'number') timer = setTimeout(entry.release, until);
    else if (until) void Promise.resolve(until).then(entry.release, entry.release);
    return handle;
  };
}
