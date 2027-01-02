import path from 'path';
import { randomUUID } from 'crypto';
import type { ExtensionHostDescriptor } from '../../extensions/domain/rpc-protocol';
import { debugLimits, type DebugPoint } from '../../extensions/domain/debug-session';
import { debugTaskName, type Configuration, type DebugUpdate, type HostDebugRequest } from '../../extensions/domain/debug';
import { asExtension } from '../owner';
import type { FeaturePorts } from '../feature-ports';
import { EventEmitter, Range, Uri } from '../vscode-api/primitives';
import { Breakpoint, DebugConsoleMode, SourceBreakpoint, type Message } from '../vscode-api/debug-types';
import { Location } from '../vscode-api/diagnostics';
import { DapSession } from './session';
import { DebugConfigurations, type DebugSessionApi } from './configurations';

export type DebugContext = {
  descriptor(owner: string): ExtensionHostDescriptor | undefined;
  file(): string | undefined;
};
type Active = {
  handle: number; session: DebugSessionApi; wire?: DapSession; started: boolean;
  output: string; timer?: ReturnType<typeof setTimeout>;
  parent?: Active; managed: boolean; closing?: boolean;
  /** The session whose console receives this output. */
  sink?: Active;
};
type SessionOptions = {
  parentSession?: DebugSessionApi; noDebug?: boolean; consoleMode?: number; lifecycleManagedByParent?: boolean;
};
type StartOptions = { noDebug?: boolean; parent?: Active; managed?: boolean; merged?: boolean; group?: number };
type BreakChanges = { added: Breakpoint[]; removed: Breakpoint[]; changed: Breakpoint[] };
type CustomEvent = { session: DebugSessionApi; event: string; body: Message };

function limited<T>(request: Promise<T>) {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('El depurador no respondió a tiempo.')), 12000);
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

class OwnerDebug {
  private configs: DebugConfigurations;
  private started = new EventEmitter<DebugSessionApi>();
  private terminated = new EventEmitter<DebugSessionApi>();
  private focus = new EventEmitter<DebugSessionApi | undefined>();
  private custom = new EventEmitter<CustomEvent>();
  private changed = new EventEmitter<BreakChanges>();
  private active?: Active;
  private focused?: DebugSessionApi;
  private sessions = new Map<number, Active>();
  private pending = new Map<number, Active | undefined>();
  private disposed = false;
  private user: DebugPoint[] = [];
  private mirror: SourceBreakpoint[] = [];
  private items: Breakpoint[] = [];

  constructor(private owner: string, private ports: FeaturePorts, private workspace: string | null,
    context: DebugContext | undefined, private next: () => number) {
    const descriptor = context?.descriptor(owner);
    this.configs = new DebugConfigurations(descriptor?.debuggers ?? [], descriptor?.dir ?? '', workspace ?? '',
      () => context?.file(), available => this.notify({ kind: 'providers', available }));
  }

  private send(change: DebugUpdate) { return this.ports.send(this.owner, 'debug', change); }
  private notify(change: DebugUpdate) {
    if (this.workspace && (!this.disposed || change.kind === 'end'))
      void this.send(change).catch(() => this.ports.warn(this.owner, 'No se pudo actualizar la depuración.'));
  }

  api() {
    const debug = this;
    return {
      ...this.configs.api(),
      get activeDebugSession() { return debug.active?.session; },
      get breakpoints() { return [...debug.items, ...debug.mirror]; },
      activeDebugConsole: {
        append: (value: string) => this.append(value),
        appendLine: (value: string) => this.append(value + '\n'),
      },
      onDidStartDebugSession: this.started.event, onDidTerminateDebugSession: this.terminated.event,
      onDidChangeActiveDebugSession: this.focus.event, onDidReceiveDebugSessionCustomEvent: this.custom.event,
      onDidChangeBreakpoints: this.changed.event,
      startDebugging: async (_folder: unknown, config: string | Configuration, options?: DebugSessionApi | SessionOptions) => {
        const settings = this.options(options);
        return settings ? this.start(config, settings) : false;
      },
      stopDebugging: async (session?: DebugSessionApi) => {
        const entries = [...this.sessions.values()].filter(entry => !session || entry.session.id === session.id);
        if (!session) this.cancelPending();
        await Promise.all(entries.map(entry => this.stop(entry)));
      },
      asDebugSourceUri: (source: { path?: string }) => {
        if (!source?.path || !this.workspace) throw new Error('El origen no es un archivo local.');
        return Uri.file(path.resolve(this.workspace, source.path));
      },
      addBreakpoints: (items: Breakpoint[]) => this.update(items, true),
      removeBreakpoints: (items: Breakpoint[]) => this.update(items, false),
    };
  }

  private update(items: Breakpoint[], add: boolean) {
    if (this.disposed || !this.workspace || !Array.isArray(items)) return;
    const changed: Breakpoint[] = [];
    for (const item of items.slice(0, debugLimits.points)) {
      if (!(item instanceof Breakpoint)) continue;
      const index = this.items.indexOf(item);
      if (add && index < 0 && this.items.length < debugLimits.points) { this.items.push(item); changed.push(item); }
      if (!add && index >= 0) { this.items.splice(index, 1); changed.push(item); }
    }
    if (!changed.length) return;
    this.changed.fire({ added: add ? changed : [], removed: add ? [] : changed, changed: [] });
    for (const entry of this.sessions.values()) {
      void entry.wire?.sync().catch(() => this.append('No se pudieron aplicar los puntos de interrupción.\n', entry));
    }
  }
  private setPoints(points: DebugPoint[]) {
    const old = this.mirror;
    const next = points.map(point => old.find(item =>
      item.location.uri.fsPath === point.path && item.location.range.start.line === point.line - 1) ??
      new SourceBreakpoint(new Location(Uri.file(point.path), new Range(point.line - 1, 0, point.line - 1, 0))));
    this.user = points;
    this.mirror = next;
    const added = next.filter(item => !old.includes(item));
    const removed = old.filter(item => !next.includes(item));
    if (added.length || removed.length) this.changed.fire({ added, removed, changed: [] });
  }

  private current(entry: Active) { return this.sessions.get(entry.handle) === entry; }
  private find(session?: DebugSessionApi) {
    if (session) for (const entry of this.sessions.values()) if (entry.session.id === session.id) return entry;
  }

  /** VS Code also accepts the parent session in place of the options. A
   * child requested after its parent ended is not started. */
  private options(input?: DebugSessionApi | SessionOptions): StartOptions | undefined {
    const options: SessionOptions = !input ? {} : 'configuration' in input ? { parentSession: input } : input as SessionOptions;
    const { parentSession, noDebug, consoleMode, lifecycleManagedByParent } = options;
    if (!parentSession) return { noDebug: noDebug === true };
    const parent = this.find(parentSession);
    if (!parent) return;
    return { parent, noDebug: (noDebug ?? parent.session.configuration.noDebug) === true,
      managed: lifecycleManagedByParent === true, merged: consoleMode === DebugConsoleMode.MergeWithParent };
  }

  /** Lifecycle requests go to the closest ancestor which controls them. */
  private manager(entry: Active) {
    while (entry.managed && entry.parent && this.current(entry.parent)) entry = entry.parent;
    return entry;
  }
  private descendants(root: Active) {
    return [...this.sessions.values()].filter(entry => {
      for (let item = entry.parent; item; item = item.parent) if (item === root) return true;
      return false;
    });
  }

  private append(text: string, entry = this.active) {
    if (!entry || !this.current(entry) || typeof text !== 'string') return;
    entry = entry.sink ?? entry;
    entry.output = (entry.output + text.slice(-debugLimits.output)).slice(-debugLimits.output);
    this.schedule(entry);
  }
  private schedule(entry: Active) {
    if (entry.timer || this.disposed) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (!entry.wire || !this.current(entry)) return;
      const canRestart = this.manager(entry).wire?.snapshot().canRestart ?? false;
      this.notify({ kind: 'state', session: entry.handle, state: { ...entry.wire.snapshot(), canRestart },
        output: entry.output, verified: entry.wire.breakpoints.snapshot() });
    }, 20);
    entry.timer.unref?.();
  }

  /** A session which is still starting takes the focus once it is ready. */
  private refocus() {
    if (this.active && !this.active.started) return;
    const session = this.active?.session;
    if (session === this.focused) return;
    this.focused = session;
    this.focus.fire(session);
  }

  private cancelPending(matches = (_parent?: Active) => true) {
    for (const [handle, parent] of this.pending) if (matches(parent)) {
      this.pending.delete(handle);
      this.notify({ kind: 'cancel', session: handle });
    }
  }

  private finish(entry: Active, error?: Error) {
    if (!this.current(entry)) return;
    clearTimeout(entry.timer);
    this.sessions.delete(entry.handle);
    if (this.active === entry) this.active = [...this.sessions.values()].pop();
    if (!this.sessions.size) this.setPoints([]);
    this.notify({ kind: 'end', session: entry.handle, output: entry.output, started: entry.started && !this.disposed,
      error: error && 'No se pudo completar la sesión de depuración.' });
    if (entry.started) this.terminated.fire(entry.session);
    this.refocus();
    if (!this.disposed) this.orphans(entry);
  }
  /** Nobody else can end a managed child once its parent is gone. The
   * others continue on their own, with the console they were showing. */
  private orphans(parent: Active) {
    this.cancelPending(item => item === parent);
    for (const entry of [...this.sessions.values()]) {
      if (entry.sink === parent) { entry.sink = undefined; entry.output = parent.output; this.schedule(entry); }
      if (entry.parent === parent && entry.managed) void this.stop(entry).catch(() => undefined);
    }
  }

  private async end(entry: Active) {
    if (entry.wire) await entry.wire.stop();
    else this.finish(entry);
  }
  /** The parent goes first, because its adapter may close the children. */
  private async stop(target: Active) {
    const root = this.manager(target);
    const children = this.descendants(root);
    const tree = new Set([root, ...children]);
    for (const entry of tree) entry.closing = true;
    this.cancelPending(parent => !!parent && tree.has(parent));
    await this.end(root);
    await Promise.all(children.map(entry => this.current(entry) && this.end(entry)));
  }

  private async start(input: string | number | Configuration, options: StartOptions = {}) {
    const { noDebug, parent, managed = false, merged = false, group } = options;
    if (!this.workspace || this.disposed) throw new Error('La depuración requiere una carpeta local de confianza.');
    if (this.pending.size + this.sessions.size >= debugLimits.sessions) return false;
    if (parent && (!this.current(parent) || parent.closing || parent.wire?.closing)) return false;
    const handle = this.next();
    this.pending.set(handle, parent);
    try {
      const configuration = await limited(this.configs.resolve(input));
      if (!configuration || this.disposed || !this.pending.has(handle)) return false;
      const { preLaunchTask: before, postDebugTask: after } = configuration;
      if ((before !== undefined && !debugTaskName(before)) || (after !== undefined && !debugTaskName(after)))
        throw new Error('Las tareas de depuración deben indicarse por nombre.');
      if (noDebug) configuration.noDebug = true;
      const { type, name } = configuration;
      const response = await this.send({ kind: 'reserve', name, type, session: handle, before, after,
        group, ...(parent && { parent: parent.handle, merged }) }) as { points?: DebugPoint[]; selected?: boolean };
      if (!Array.isArray(response?.points)) return false;
      if (this.disposed || !this.pending.delete(handle)) { this.notify({ kind: 'end', session: handle, output: '' }); return false; }
      this.setPoints(response.points);
      const session: DebugSessionApi = {
        type, name, id: randomUUID(), configuration, workspaceFolder: this.configs.folder, parentSession: parent?.session,
        customRequest: async (command, args) => {
          if (!entry.wire || !this.current(entry)) throw new Error('Sesión inactiva.');
          return entry.wire.custom(command, args);
        },
        getDebugProtocolBreakpoint: async point => this.current(entry) ? entry.wire?.breakpoints.get(point) : undefined,
      };
      const entry: Active = { session, handle, started: false, output: '', parent, managed,
        sink: merged ? parent?.sink ?? parent : undefined };
      this.sessions.set(handle, entry);
      if (response.selected !== false || !this.active) this.active = entry;
      try {
        const adapter = await limited(this.configs.adapter(session));
        if (!this.current(entry) || this.disposed) return false;
        entry.wire = new DapSession({
          type, workspace: this.workspace, configuration, ...adapter, points: () => this.user,
          breakpoints: () => this.items, output: text => this.append(text, entry), changed: () => this.schedule(entry),
          custom: (event, body) => this.custom.fire({ session, event, body }),
          child: config => this.start(config as Configuration, { parent: entry, noDebug: configuration.noDebug === true }),
          ended: error => this.finish(entry, error),
        });
        if (!await entry.wire.start() || !this.current(entry)) return false;
        entry.started = true;
        this.started.fire(session);
        this.refocus();
        this.schedule(entry);
        return true;
      } catch (error) {
        this.finish(entry, error instanceof Error ? error : new Error('Adaptador inválido.'));
        return false;
      }
    } finally { this.pending.delete(handle); }
  }

  async accept(query: HostDebugRequest) {
    if (!this.workspace || this.disposed) return false;
    if (query?.action === 'list') return limited(this.configs.list());
    if (query?.action === 'launch') return this.start(query.ticket, { group: query.group });
    const entry = this.sessions.get(query?.session);
    if (!entry) return false;
    if (query.action === 'select') {
      this.active = entry;
      this.refocus();
      return true;
    }
    if (query.action === 'clear') {
      const target = entry.sink ?? entry;
      target.output = '';
      this.schedule(target);
      return true;
    }
    if (query.action === 'points') {
      this.setPoints(query.points);
      await entry.wire?.sync();
      return true;
    }
    if (query.action === 'stop') { await this.stop(entry); return true; }
    const target = query.action === 'restart' ? this.manager(entry) : entry;
    return target.wire?.control(query) ?? false;
  }

  dispose() {
    this.cancelPending();
    this.disposed = true;
    this.configs.dispose();
    for (const entry of [...this.sessions.values()]) {
      entry.wire?.dispose();
      this.finish(entry);
    }
    for (const event of [this.started, this.terminated, this.focus, this.custom, this.changed]) event.dispose();
  }
}

export class HostDebug {
  private next = 1;
  private owners = new Map<string, OwnerDebug>();
  constructor(private ports: FeaturePorts, private workspace: string | null, private context?: DebugContext) {}
  api(owner: string) {
    let group = this.owners.get(owner);
    if (!group) {
      group = new OwnerDebug(owner, this.ports, this.workspace, this.context, () => this.next++);
      this.owners.set(owner, group);
    }
    return group.api();
  }
  accept(owner: string, query: HostDebugRequest) {
    return asExtension(owner, () => this.owners.get(owner)?.accept(query) ?? false);
  }
  release(owner?: string) {
    for (const [id, group] of this.owners) if (!owner || owner === id) {
      group.dispose();
      this.owners.delete(id);
    }
  }
}
