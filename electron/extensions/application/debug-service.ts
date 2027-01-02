import { DebugPoints, type PointStore } from './debug-points';
import { DebugSessions, type DebugEntry as Entry } from './debug-sessions';
import { DebugCompounds, runDebugTask, type CompoundRun, type Configuration } from './debug-compounds';
import {
  debugNumber, debugText, emptyInspection, readValues, type DebugControl, type DebugPoint,
} from '../domain/debug-session';
import {
  debugTaskName, debugType, type Compound, type DebuggerContribution, type DebugOffer, type DebugRequest,
  type DebugResponse, type DebugSnapshot, type DebugUpdate, type HostDebugRequest,
} from '../domain/debug';
import { executionTarget, type LocationAccess } from './execution-target';
import { parseActivationEvent } from '../domain/activation-events';

export type DebugOwner = { id: string; debuggers?: DebuggerContribution[]; activationEvents?: readonly string[] };
type Options = LocationAccess & {
  store?: PointStore;
  runTask?(name: string, signal: AbortSignal): Promise<boolean>;
  compounds?(root: string): Promise<Compound[]>;
  realpath(file: string): Promise<string>;
  activate(owner: string, reason: string): Promise<void>;
  changed(): void;
  send(owner: string, payload: HostDebugRequest): Promise<unknown>;
};

function control(data: DebugControl): DebugControl | null {
  const action = data.action;
  switch (action) {
    case 'pause': case 'continue': case 'next': case 'stepIn': case 'stepOut': case 'stepBack': case 'restart': case 'stop':
      return { action };
    case 'thread': case 'frame': case 'location': case 'variables':
      return debugNumber(data.id) ? { action, id: data.id } : null;
    case 'evaluate':
      return typeof data.expression === 'string' && data.expression.length <= 4096 ? { action, expression: data.expression } : null;
    default: return null;
  }
}

export class DebugService {
  private revision = 0;
  private next = 1;
  private owners = new Set<string>();
  private declarations = new Map<string, string>();
  private registered = new Set<string>();
  private choices = new Map<number, Configuration>();
  private grouped: DebugSnapshot['choices'] = [];
  private readonly compounds: DebugCompounds;
  private readonly marks: DebugPoints;
  private readonly sessions = new DebugSessions();
  private get active() { return this.sessions.active; }
  private get points() { return this.marks.values; }
  private loading = false;
  private error?: string;
  constructor(private options: Options) {
    this.compounds = new DebugCompounds({
      runTask: options.runTask, changed: () => this.changed(), launch: (config, run) => this.launch(config, run),
    });
    this.marks = new DebugPoints(options, async () => {
      const entries = [...this.sessions.entries.values()];
      for (const entry of entries) entry.verified = [];
      this.changed();
      await Promise.all(entries.map(async entry => {
        if (entry.hook || !this.sessions.has(entry)) return;
        try {
          const ok = await this.options.send(entry.view.owner, { action: 'points', session: entry.handle, points: this.points });
          if (ok !== false) return;
        } catch { /* A second adapter should still receive this change. */ }
        if (this.sessions.has(entry)) {
          this.error = 'No se pudieron comunicar los puntos a «' + entry.view.name + '».';
          this.changed();
        }
      }));
    });
  }

  listen() { return this.marks.listen(); }

  begin(records: DebugOwner[]) {
    this.sessions.reset();
    this.owners = new Set(records.map(record => record.id));
    this.declarations.clear();
    this.registered.clear();
    this.choices.clear();
    this.grouped = [];
    this.compounds.reset();
    this.marks.begin(records.length > 0);
    this.loading = false;
    this.error = undefined;
    for (const record of records) {
      const event = record.activationEvents?.find(name => parseActivationEvent(name).kind === 'debug');
      const type = record.debuggers?.[0]?.type;
      if (event || type) this.declarations.set(record.id, event ?? 'onDebugResolve:' + type);
    }
    this.changed();
  }

  private allowed() { return this.options.trusted() && !!this.options.workspace(); }
  private changed() { this.revision++; this.options.changed(); }
  snapshot(): DebugSnapshot {
    if (!this.allowed()) return { revision: this.revision, available: false, loading: false, choices: [], points: [], sessions: [], output: '' };
    return {
      revision: this.revision, available: !!(this.declarations.size || this.registered.size || this.active),
      loading: this.loading, choices: [...Array.from(this.choices.values(), entry => entry.choice), ...this.grouped],
      points: this.active?.verified.length ? this.active.verified : this.points,
      output: this.sessions.output, error: this.error ?? this.marks.warning,
      session: this.active?.view, sessions: this.sessions.list(), preparing: this.compounds.preparing,
    };
  }

  update(owner: string, change: DebugUpdate): boolean | { points: DebugPoint[] } | Promise<boolean | { points: DebugPoint[] }> {
    if (!this.allowed() || !this.owners.has(owner) || !change) return false;
    if (change.kind === 'providers') {
      if (change.available) this.registered.add(owner);
      else {
        this.registered.delete(owner);
        for (const [key, entry] of this.choices) if (entry.choice.owner === owner) this.choices.delete(key);
      }
      this.changed();
      return true;
    }
    const handle = change.session;
    if (!debugNumber(handle) || !handle) return false;
    if (change.kind === 'reserve') {
      if (this.marks.ready) {
        const owners = this.owners;
        return this.marks.ready.then(() => owners === this.owners ? this.update(owner, change) : false);
      }
      const name = debugText(change.name);
      if (!name || !debugType(change.type) ||
          (!this.declarations.has(owner) && !this.registered.has(owner))) return false;
      const { before, after } = change;
      if ((before !== undefined && !debugTaskName(before)) || (after !== undefined && !debugTaskName(after)) ||
          ((before || after) && !this.options.runTask)) {
        this.error = 'No se pueden ejecutar las tareas de la configuración.';
        this.changed();
        return false;
      }
      const parent = change.parent === undefined ? undefined : this.sessions.find(owner, change.parent);
      if (change.parent !== undefined && (!parent || parent.hook)) return false;
      const run = change.group === undefined ? undefined : this.compounds.claim(change.group, owner);
      if (change.group !== undefined && !run) return false;
      const entry = this.sessions.open({ key: this.next++, owner, handle, type: change.type, name, after,
        parent, run, merged: change.merged === true });
      if (!entry) return false;
      this.error = undefined;
      if (before) return this.before(entry, before);
      this.changed();
      return this.reserved(entry);
    }
    const entry = this.sessions.find(owner, handle);
    if (!entry) return false;
    if (entry.hook) {
      if (change.kind !== 'cancel') return false;
      entry.hook.abort();
      return true;
    }
    if (change.kind === 'state') {
      const result = this.sessions.state(entry, change, this.points);
      if (!result) return false;
      if (result.moved) void this.follow().catch(() => undefined);
    } else if (change.kind === 'end') {
      this.sessions.ending(entry, change.output);
      const error = debugText(change.error);
      if (error) this.error = entry.view.name + ' · ' + error;
      if (change.started === true && entry.after) {
        void this.after(entry, entry.after);
        return true;
      }
      this.close(entry);
    } else return false;
    this.changed();
    return true;
  }

  private reserved(entry: Entry) {
    return { points: this.points, ...(entry !== this.active && { selected: false }) };
  }

  /** Each owner follows the session shown in the window. Selections are sent
   * in the order they happen, so the last one wins on both sides. */
  private async follow(entry = this.active) {
    if (!entry || entry.hook) return true;
    return await this.options.send(entry.view.owner, { action: 'select', session: entry.handle }) === true;
  }
  private close(entry: Entry) {
    const selected = entry === this.active;
    this.sessions.close(entry);
    if (selected) void this.follow().catch(() => undefined);
  }

  private async hook(entry: Entry, phase: 'before' | 'after', name: string) {
    const controller = new AbortController();
    entry.hook = controller;
    entry.view = { ...entry.view, ...emptyInspection(), phase: phase === 'before' ? 'starting' : 'stopping',
      reason: undefined, task: { phase, name } };
    this.changed();
    const success = await runDebugTask(this.options.runTask!, name, controller);
    if (!this.sessions.has(entry)) return false;
    const ok = success && this.allowed();
    if (!ok) {
      const label = phase === 'before' ? 'previa' : 'posterior';
      this.error = 'No se completó la tarea ' + label + ' «' + name + '».';
    }
    return ok;
  }

  private async before(entry: Entry, name: string) {
    const ready = await this.hook(entry, 'before', name);
    if (!this.sessions.has(entry)) return false;
    entry.hook = undefined;
    entry.view = { ...entry.view, task: undefined };
    if (!ready) this.close(entry);
    this.changed();
    return ready ? this.reserved(entry) : false;
  }

  private async after(entry: Entry, name: string) {
    await this.hook(entry, 'after', name);
    if (!this.sessions.has(entry)) return;
    this.close(entry);
    this.changed();
  }

  private async launch({ choice, ticket }: Configuration, run?: CompoundRun) {
    return await this.options.send(choice.owner, { action: 'launch', ticket, ...(run && { group: run.key }) }) === true;
  }

  /** Stopping one session of a compound with stopAll ends the others too. A
   * cleanup task which is already running is left to finish. */
  private async stopAll(entry: Entry, run: CompoundRun) {
    run.source.abort();
    const results = await Promise.allSettled(this.sessions.group(run).map(async item => {
      if (!item.hook) return this.options.send(item.view.owner, { action: 'stop', session: item.handle });
      if (item === entry || item.view.task?.phase === 'before') item.hook.abort();
      return true;
    }));
    return results.every(result => result.status === 'fulfilled');
  }

  private async refresh() {
    if (this.loading) return false;
    const owners = this.owners;
    const valid = () => this.allowed() && this.owners === owners;
    const root = this.options.workspace()!;
    this.loading = true;
    this.error = undefined;
    this.changed();
    try {
      const entries = [...this.declarations].slice(0, 64);
      const [results, compounds] = await Promise.all([
        Promise.allSettled(entries.map(([owner, event]) => this.options.activate(owner, event))),
        this.options.compounds?.(root).catch(() => null) ?? [],
      ]);
      if (!valid()) return false;
      const candidates = new Set([...entries.map(([id]) => id), ...this.registered]);
      const offers = await Promise.allSettled([...candidates].slice(0, 64).map(async owner => ({
        owner, data: await this.options.send(owner, { action: 'list' }),
      })));
      if (!valid()) return false;
      this.choices.clear();
      for (const result of offers) {
        if (result.status !== 'fulfilled' || !Array.isArray(result.value.data)) continue;
        const { owner, data } = result.value;
        for (const row of data.slice(0, 64) as DebugOffer[]) {
          if (this.choices.size >= 256) break;
          const name = debugText(row?.name);
          if (!name || !debugType(row.type) || !debugNumber(row.ticket) ||
              !['provider', 'extension', 'project'].includes(row.from)) continue;
          const key = this.next++;
          const choice = { name, key, owner, type: row.type, from: row.from };
          this.choices.set(key, { ticket: row.ticket, choice });
        }
      }
      if ([...results, ...offers].some(result => result.status === 'rejected'))
        this.error = 'Algún depurador no pudo cargar sus configuraciones.';
      if (!compounds) this.error ??= 'No se pudo leer .vscode/launch.json.';
      this.grouped = this.compounds.offer(compounds ?? [], this.choices.values(), () => this.next++);
      return true;
    } finally {
      if (owners === this.owners) { this.loading = false; this.changed(); }
    }
  }

  async request(query: DebugRequest): Promise<DebugResponse> {
    if (!this.allowed() || !query) return false;
    const owners = this.owners;
    try {
      if (query.action === 'refresh') return await this.refresh();
      if (query.action === 'select') {
        const entry = this.sessions.entries.get(query.session);
        if (!entry) return false;
        if (entry === this.active) return true;
        this.sessions.active = entry;
        this.error = undefined;
        this.changed();
        return await this.follow() && this.sessions.has(entry);
      }
      if (query.action === 'clear') {
        const entry = this.active;
        if (query.session !== undefined && query.session !== entry?.view.key) return false;
        if (entry && !entry.hook) await this.options.send(entry.view.owner, { action: 'clear', session: entry.handle });
        if (owners !== this.owners || entry !== this.active) return false;
        this.sessions.clearOutput(entry);
        this.error = undefined;
        this.changed();
        return true;
      }
      if (query.action === 'toggle') return await this.marks.mark({ path: query.path, line: query.line });
      if (query.action === 'removeAll') return await this.marks.mark();
      if (query.action === 'launch') {
        const config = this.choices.get(query.key);
        const { free } = this.sessions;
        if (this.loading || free <= 0 || !(config || this.compounds.has(query.key))) return false;
        if (!config) this.error = undefined;
        const error = config ? !await this.launch(config) && 'No se pudo iniciar la configuración seleccionada.'
          : await this.compounds.start(query.key, free);
        if (owners !== this.owners || !this.allowed()) return false;
        if (error) {
          this.error ??= error;
          this.changed();
        }
        return !error;
      }
      if (query.action === 'cancel') return this.compounds.cancel(query.key);
      const entry = this.active;
      if (!entry || !('session' in query) || query.session !== entry.view.key) return false;
      if (query.action === 'stop' && entry.run?.stopAll) return await this.stopAll(entry, entry.run);
      if (entry.hook) {
        if (query.action !== 'stop') return false;
        entry.hook.abort();
        return true;
      }
      const command = control(query);
      if (!command) return false;
      const response = await this.options.send(entry.view.owner, { ...command, session: entry.handle });
      if (owners !== this.owners || !this.allowed()) return false;
      if (query.action === 'stop') return response === true;
      if (!this.sessions.has(entry)) return false;
      if (query.action === 'location') {
        const target = await executionTarget(this.options, entry.view.owner, response);
        return target && this.active === entry && entry.view.phase === 'paused' ? target : false;
      }
      if (query.action === 'variables') return Array.isArray(response) ? readValues(response) : false;
      return response === true;
    } catch {
      if (owners === this.owners) { this.error = 'El depurador no pudo completar la acción.'; this.changed(); }
      return false;
    }
  }
}
