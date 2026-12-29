import {
  readLaunch, terminalLimits, terminalName, TerminalExitReason, type TerminalEvent, type TerminalLaunch,
  type TerminalAction, type TerminalStarted,
} from '../extensions/domain/terminals';
import type { FeaturePorts } from './feature-ports';
import { asExtension } from './owner';
import { Disposable, EventEmitter, Uri, type Event } from './vscode-api/primitives';
import { resourcePath } from './vscode-api/resource-uri';

export type Dimensions = { columns: number; rows: number };
export type PseudoTerminal = {
  open(size?: Dimensions): void; close(): void;
  handleInput?(text: string): void; setDimensions?(size: Dimensions): void;
  onDidWrite: Event<string>; onDidClose?: Event<number | void>; onDidChangeName?: Event<string>;
};
export type TerminalOptions = Omit<TerminalLaunch, 'name' | 'virtual' | 'initialShow' | 'cwd' | 'shellArgs'> & {
  name?: string; cwd?: Uri | string; shellArgs?: string | readonly string[]; pty?: PseudoTerminal;
};
type Status = { code?: number; reason: number };
type Terminal = {
  readonly name: string; readonly processId: Promise<number | undefined>; readonly exitStatus?: Status;
  readonly state: { isInteractedWith: boolean }; readonly creationOptions: TerminalOptions;
  sendText(text: string, shouldExecute?: boolean): void;
  show(preserveFocus?: boolean): void; hide(): void; dispose(): void;
};
type Call = TerminalAction extends infer E ? E extends TerminalAction ? Omit<E, 'handle'> : never : never;

function normalize(input: TerminalOptions) {
  if (input.pty && (typeof input.pty.onDidWrite !== 'function' || typeof input.pty.open !== 'function' ||
    typeof input.pty.close !== 'function')) throw new TypeError('Pseudoterminal inválida.');
  const result = readLaunch({
    name: terminalName(input.name) || 'Terminal', virtual: !!input.pty,
    cwd: input.cwd instanceof Uri ? resourcePath(input.cwd) : input.cwd,
    shellPath: input.shellPath, strictEnv: input.strictEnv, message: input.message,
    shellArgs: typeof input.shellArgs === 'string' ? [input.shellArgs] : input.shellArgs?.slice(),
    env: input.env && Object.fromEntries(Object.entries(input.env).filter(([, value]) => value !== undefined)),
  });
  if (!result) throw new TypeError('No se pudo validar la configuración de la terminal.');
  return result;
}

class WindowTerminals {
  private sessions = new Map<number, Terminal>();
  private handlers = new Map<number, (event: TerminalEvent) => void>();
  private current?: Terminal;
  private closed = false;
  private opened = new EventEmitter<Terminal>();
  private ended = new EventEmitter<Terminal>();
  private activated = new EventEmitter<Terminal | undefined>();
  private changed = new EventEmitter<Terminal>();
  constructor(private owner: string, private ports: FeaturePorts, private next: () => number, private trusted: boolean) {}

  api() {
    const group = this;
    return {
      get terminals() { return [...group.sessions.values()]; },
      get activeTerminal() { return group.current; },
      onDidOpenTerminal: this.opened.event,
      onDidCloseTerminal: this.ended.event,
      onDidChangeActiveTerminal: this.activated.event,
      onDidChangeTerminalState: this.changed.event,
      createTerminal: (input: string | TerminalOptions = {}, shellPath?: string, shellArgs?: string | string[]) =>
        this.create(typeof input === 'string' ? { name: input, shellPath, shellArgs } : input),
    };
  }

  create(options: TerminalOptions, taskRun?: number): Terminal {
    if (!this.trusted || this.closed) throw new Error('La terminal requiere una carpeta de confianza.');
    if (this.sessions.size >= terminalLimits.perOwner) throw new Error('Demasiadas terminales de esta extensión.');
    const launch = normalize(options);
    const handle = this.next();
    const send = async (action: Call) => this.ports.send(this.owner, 'terminal', { handle, ...action });
    const pty = options.pty;
    const subscriptions: Disposable[] = [];
    const creationOptions = Object.freeze({ ...options });
    let status: Status | undefined;
    let interacted = false;
    let name = launch.name;
    let opened = false;
    let closing = false;
    let initialFocus: boolean | undefined;
    let launching = false;
    const warn = () => this.ports.warn(this.owner, 'No se pudo completar la operación de terminal.');
    const active = (value: boolean) => {
      if (value === (this.current === terminal)) return;
      this.current = value ? terminal : undefined;
      this.activated.fire(this.current);
    };
    const finish = (code: number | undefined, reason: number) => {
      if (status) return;
      status = { code, reason };
      this.sessions.delete(handle);
      this.handlers.delete(handle);
      active(false);
      for (const item of subscriptions) {
        try { item.dispose(); } catch { warn(); }
      }
      if (pty && opened) {
        try { asExtension(this.owner, () => pty.close()); } catch { warn(); }
      }
      this.ended.fire(terminal);
    };
    const ready = Promise.resolve().then(async () => {
      if (closing || this.closed) { finish(undefined, TerminalExitReason.Extension); return; }
      launching = true;
      const result = await send({ action: 'create', ...(taskRun && { taskRun }), options: { ...launch, initialShow: initialFocus } }) as TerminalStarted | null;
      if (!result?.id) throw new Error('Terminal rechazada.');
      if (status || closing || this.closed) {
        await send({ action: 'dispose' });
        finish(undefined, TerminalExitReason.Extension);
        return;
      }
      opened = true;
      this.opened.fire(terminal);
      if (pty) {
        subscriptions.push(pty.onDidWrite(text => {
          if (typeof text !== 'string' || status) return;
          for (let offset = 0; offset < text.length; offset += terminalLimits.text)
            void send({ action: 'write', text: text.slice(offset, offset + terminalLimits.text) }).catch(warn);
        }));
        if (pty.onDidClose) subscriptions.push(pty.onDidClose(code => {
          if (!status) void send({ action: 'end', code: typeof code === 'number' ? code : undefined }).catch(warn);
        }));
        if (pty.onDidChangeName) subscriptions.push(pty.onDidChangeName(next => {
          if (!terminalName(next) || status) return;
          name = terminalName(next);
          void send({ action: 'rename', name }).catch(warn);
        }));
        pty.open({ columns: 80, rows: 24 });
      }
      return result.pid;
    }).catch(() => {
      if (opened) void send({ action: 'dispose' }).catch(() => undefined);
      warn();
      finish(undefined, TerminalExitReason.Unknown);
      return undefined;
    });
    const enqueue = (action: Call) => {
      if (closing || status) return;
      void ready.then(() => {
        if (!status && !closing) return send(action);
      }).catch(warn);
    };
    const terminal: Terminal = {
      get name() { return name; },
      creationOptions, processId: ready,
      get exitStatus() { return status; },
      get state() { return { isInteractedWith: interacted }; },
      sendText(text, execute = true) {
        if (typeof text !== 'string' || text.length >= terminalLimits.text) throw new TypeError('Entrada de terminal inválida.');
        const normalized = text.replace(/\r?\n/g, '\r');
        enqueue({ action: 'send', text: normalized + (execute && !normalized.endsWith('\r') ? '\r' : '') });
      },
      show(preserveFocus = false) {
        if (!launching) { initialFocus = !!preserveFocus; return; }
        enqueue({ action: 'show', preserveFocus });
      },
      hide() { initialFocus = undefined; enqueue({ action: 'hide' }); },
      dispose: () => {
        if (closing || status) return;
        closing = true;
        void ready.then(async () => {
          if (status) return;
          await send({ action: 'dispose' }).catch(warn);
          finish(undefined, TerminalExitReason.Extension);
        });
      },
    };
    this.sessions.set(handle, terminal);
    this.handlers.set(handle, event => {
      switch (event.kind) {
        case 'active': active(event.active); break;
        case 'interact':
          if (!interacted) { interacted = true; this.changed.fire(terminal); }
          break;
        case 'input': pty?.handleInput?.(event.text); break;
        case 'dimensions': pty?.setDimensions?.({ columns: event.columns, rows: event.rows }); break;
        case 'exit': finish(event.code, event.reason); break;
      }
    });
    return terminal;
  }

  accept(event: TerminalEvent) {
    const handler = this.handlers.get(event?.handle);
    if (!handler) return false;
    asExtension(this.owner, () => handler(event));
    return true;
  }

  dispose() {
    this.closed = true;
    for (const session of this.sessions.values()) session.dispose();
    for (const events of [this.opened, this.ended, this.activated, this.changed]) events.dispose();
  }
}

export class HostTerminals {
  private next = 1;
  private groups = new Map<string, WindowTerminals>();
  constructor(private ports: FeaturePorts, private trusted: boolean) {}
  private group(owner: string) {
    let group = this.groups.get(owner);
    if (!group) {
      group = new WindowTerminals(owner, this.ports, () => this.next++, this.trusted);
      this.groups.set(owner, group);
    }
    return group;
  }
  api(owner: string) { return this.group(owner).api(); }
  createTaskTerminal(owner: string, options: TerminalOptions, run: number) {
    return this.group(owner).create(options, run);
  }
  accept(owner: string, event: TerminalEvent) { return this.groups.get(owner)?.accept(event) ?? false; }
  release(owner?: string) {
    for (const [id, group] of this.groups) if (!owner || id === owner) {
      group.dispose();
      this.groups.delete(id);
    }
  }
}
