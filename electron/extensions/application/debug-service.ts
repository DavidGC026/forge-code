import { DebugPoints, type PointStore } from './debug-points';
import { DebugSessions, type DebugEntry as Entry } from './debug-sessions';
import {
  debugNumber, debugText, emptyInspection, readValues, type DebugControl, type DebugPoint,
} from '../domain/debug-session';
import {
  debugTaskLimit, debugTaskName, debugType, type DebugChoice, type DebuggerContribution, type DebugOffer, type DebugRequest,
  type DebugResponse, type DebugSnapshot, type DebugUpdate, type HostDebugRequest,
} from '../domain/debug';
import { executionTarget, type LocationAccess } from './execution-target';
import { parseActivationEvent } from '../domain/activation-events';

export type DebugOwner = { id: string; debuggers?: DebuggerContribution[]; activationEvents?: readonly string[] };
type Options = LocationAccess & {
  store?: PointStore;
  runTask?(name: string, signal: AbortSignal): Promise<boolean>;
  realpath(file: string): Promise<string>;
  activate(owner: string, reason: string): Promise<void>;
  changed(): void;
  send(owner: string, payload: HostDebugRequest): Promise<unknown>;
};
type Configuration = { choice: DebugChoice; ticket: number };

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
  private readonly marks: DebugPoints;
  private readonly sessions = new DebugSessions();
  private get active() { return this.sessions.active; }
  private get points() { return this.marks.values; }
  private loading = false;
  private error?: string;
  constructor(private options: Options) {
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
      loading: this.loading, choices: Array.from(this.choices.values(), entry => entry.choice),
      points: this.active?.verified.length ? this.active.verified : this.points,
      output: this.active?.output ?? this.sessions.lastOutput, error: this.error ?? this.marks.warning,
      session: this.active?.view, sessions: this.sessions.list(),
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
      const entry = this.sessions.open(this.next++, owner, handle, change.type, name, after);
      if (!entry) return false;
      this.error = undefined;
      if (before) return this.before(entry, before);
      this.changed();
      return { points: this.points };
    }
    const entry = this.sessions.find(owner, handle);
    if (!entry) return false;
    if (entry.hook) {
      if (change.kind !== 'cancel') return false;
      entry.hook.abort();
      return true;
    }
    if (change.kind === 'state') {
      if (!this.sessions.state(entry, change, this.points)) return false;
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
    const { signal } = controller;
    const aborted = new Promise<false>(resolve => signal.addEventListener('abort', () => resolve(false), { once: true }));
    const timer = setTimeout(() => controller.abort(), debugTaskLimit);
    timer.unref?.();
    let success = false;
    try {
      success = await Promise.race([this.options.runTask!(name, signal), aborted]) === true && !signal.aborted;
    } catch { /* Keep project details out of the session error. */ }
    finally { clearTimeout(timer); }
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
    return ready ? { points: this.points, ...(entry !== this.active && { selected: false }) } : false;
  }

  private async after(entry: Entry, name: string) {
    await this.hook(entry, 'after', name);
    if (!this.sessions.has(entry)) return;
    this.close(entry);
    this.changed();
  }

  private async refresh() {
    if (this.loading) return false;
    const owners = this.owners;
    const valid = () => this.allowed() && this.owners === owners;
    this.loading = true;
    this.error = undefined;
    this.changed();
    try {
      const entries = [...this.declarations].slice(0, 64);
      const results = await Promise.allSettled(entries.map(([owner, event]) => this.options.activate(owner, event)));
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
        if (entry) entry.output = '';
        else this.sessions.lastOutput = '';
        this.error = undefined;
        this.changed();
        return true;
      }
      if (query.action === 'toggle') return await this.marks.mark({ path: query.path, line: query.line });
      if (query.action === 'removeAll') return await this.marks.mark();
      if (query.action === 'launch') {
        const config = this.choices.get(query.key);
        if (this.sessions.full || this.loading || !config) return false;
        const result = await this.options.send(config.choice.owner, { action: 'launch', ticket: config.ticket });
        if (owners !== this.owners || !this.allowed()) return false;
        if (result !== true) {
          this.error ??= 'No se pudo iniciar la configuración seleccionada.';
          this.changed();
        }
        return result === true;
      }
      const entry = this.active;
      if (!entry || !('session' in query) || query.session !== entry.view.key) return false;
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
