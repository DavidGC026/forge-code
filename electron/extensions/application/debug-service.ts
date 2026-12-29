import path from 'path';
import { stripVTControlCharacters } from 'util';
import {
  debugLimits, debugNumber, debugText, emptyInspection, readDebugState, readValues, type DebugControl, type DebugPoint,
} from '../domain/debug-session';
import {
  debugTaskLimit, debugTaskName, debugType, type ActiveDebug, type DebugChoice, type DebuggerContribution, type DebugOffer, type DebugRequest,
  type DebugResponse, type DebugSnapshot, type DebugUpdate, type HostDebugRequest,
} from '../domain/debug';
import { executionTarget, inside, type LocationAccess } from './execution-target';
import { parseActivationEvent } from '../domain/activation-events';

export type DebugOwner = { id: string; debuggers?: DebuggerContribution[]; activationEvents?: readonly string[] };
type Options = LocationAccess & {
  runTask?(name: string, signal: AbortSignal): Promise<boolean>;
  realpath(file: string): Promise<string>;
  activate(owner: string, reason: string): Promise<void>;
  changed(): void;
  send(owner: string, payload: HostDebugRequest): Promise<unknown>;
};
type Entry = { view: ActiveDebug; handle: number; after?: string; hook?: AbortController };
type Configuration = { choice: DebugChoice; ticket: number };

function output(text: unknown) {
  return typeof text === 'string' ? stripVTControlCharacters(text.slice(-debugLimits.output))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '') : '';
}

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
  private points: DebugPoint[] = [];
  private active?: Entry;
  private loading = false;
  private output = '';
  private error?: string;
  constructor(private options: Options) {}

  begin(records: DebugOwner[]) {
    this.active?.hook?.abort();
    this.owners = new Set(records.map(record => record.id));
    this.declarations.clear();
    this.registered.clear();
    this.choices.clear();
    this.points = [];
    this.output = '';
    this.active = undefined;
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
    if (!this.allowed()) return { revision: this.revision, available: false, loading: false, choices: [], points: [], output: '' };
    return {
      revision: this.revision, available: !!(this.declarations.size || this.registered.size || this.active),
      loading: this.loading, choices: Array.from(this.choices.values(), entry => entry.choice),
      points: this.points, output: this.output, error: this.error, session: this.active?.view,
    };
  }

  update(owner: string, change: DebugUpdate) {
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
      const name = debugText(change.name);
      if (!name || !debugType(change.type) || this.active ||
          (!this.declarations.has(owner) && !this.registered.has(owner))) return false;
      const { before, after } = change;
      if ((before !== undefined && !debugTaskName(before)) || (after !== undefined && !debugTaskName(after)) ||
          ((before || after) && !this.options.runTask)) {
        this.error = 'No se pueden ejecutar las tareas de la configuración.';
        this.changed();
        return false;
      }
      this.output = '';
      this.error = undefined;
      this.active = { handle, after, view: {
        owner, key: this.next++, type: change.type, name, ...emptyInspection(), phase: 'starting',
        sequence: 0, canStepBack: false, canRestart: false,
      } };
      if (before) return this.before(this.active, before);
      this.changed();
      return { points: this.points };
    }
    const entry = this.active;
    if (!entry || entry.hook || entry.view.owner !== owner || entry.handle !== handle) return false;
    if (change.kind === 'state') {
      const state = readDebugState(change.state);
      if (!state || state.sequence < entry.view.sequence || !Array.isArray(change.verified)) return false;
      entry.view = { ...entry.view, ...state };
      const verified = change.verified.slice(0, debugLimits.points);
      this.points = this.points.map(point => {
        const known = verified.find(item => item?.line === point.line && item?.path === point.path);
        return { ...point, verified: known && known.verified === true };
      });
    } else if (change.kind === 'end') {
      this.error = debugText(change.error) || undefined;
      this.points = this.points.map(({ path, line }) => ({ path, line }));
      if (change.started === true && entry.after) {
        this.output = output(change.output);
        void this.after(entry, entry.after);
        return true;
      }
      this.active = undefined;
    } else return false;
    this.output = output(change.output);
    this.changed();
    return true;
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
    if (entry !== this.active) return false;
    const ok = success && this.allowed();
    if (!ok) {
      const label = phase === 'before' ? 'previa' : 'posterior';
      this.error = 'No se completó la tarea ' + label + ' «' + name + '».';
    }
    return ok;
  }

  private async before(entry: Entry, name: string) {
    const ready = await this.hook(entry, 'before', name);
    if (entry !== this.active) return false;
    entry.hook = undefined;
    entry.view = { ...entry.view, task: undefined };
    if (!ready) this.active = undefined;
    this.changed();
    return ready ? { points: this.points } : false;
  }

  private async after(entry: Entry, name: string) {
    await this.hook(entry, 'after', name);
    if (entry !== this.active) return;
    this.active = undefined;
    this.changed();
  }

  private async refresh() {
    if (this.loading || this.active) return false;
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

  private async mark(query: Extract<DebugRequest, { action: 'toggle' | 'clear' | 'refresh' | 'removeAll' }>) {
    const owners = this.owners;
    if (query.action === 'removeAll') this.points = [];
    else if (query.action === 'toggle') {
      const root = this.options.workspace();
      const { path: file, line } = query;
      if (!root || !debugNumber(line) || !line || typeof file !== 'string' || file.length > 4096 ||
          !path.isAbsolute(file) || !inside(root, file)) return false;
      const [base, target] = await Promise.all([this.options.realpath(root), this.options.realpath(file)]);
      if (!inside(base, target) || !await this.options.file(target) || this.owners !== owners || !this.allowed()) return false;
      const matches = (point: DebugPoint) => point.path === file && point.line === line;
      if (this.points.some(matches)) this.points = this.points.filter(point => !matches(point));
      else if (this.points.length < debugLimits.points) this.points = [...this.points, { path: file, line }];
      else return false;
    }
    this.changed();
    const entry = this.active;
    if (entry && !entry.hook) await this.options.send(entry.view.owner, { action: 'points', session: entry.handle, points: this.points });
    return true;
  }

  async request(query: DebugRequest): Promise<DebugResponse> {
    if (!this.allowed() || !query) return false;
    const owners = this.owners;
    try {
      if (query.action === 'refresh') return await this.refresh();
      if (query.action === 'clear') {
        if (this.active && !this.active.hook) await this.options.send(this.active.view.owner, { action: 'clear', session: this.active.handle });
        if (owners !== this.owners) return false;
        this.output = '';
        this.error = undefined;
        this.changed();
        return true;
      }
      if (query.action === 'toggle' || query.action === 'removeAll') return await this.mark(query);
      if (query.action === 'launch') {
        const config = this.choices.get(query.key);
        if (this.active || this.loading || !config) return false;
        const result = await this.options.send(config.choice.owner, { action: 'launch', ticket: config.ticket });
        if (owners !== this.owners || !this.allowed()) return false;
        if (result !== true && !this.active) {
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
      if (this.active !== entry) return false;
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
