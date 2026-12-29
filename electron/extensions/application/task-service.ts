import { ConfiguredTasks, type TaskProvider } from './configured-tasks';
import { projectTaskOwner, type ProjectTask } from '../domain/project-tasks';
import { ProjectTaskService, type ProjectTaskOptions } from './project-task-service';
import {
  taskLabel, taskLimit, taskType, type TaskCard, type TaskDeclaration, type TaskRequest, type TaskRun,
  type TaskOffer, type TaskSnapshot, type TaskUpdate, type HostTaskRequest,
} from '../domain/tasks';
import type { ProblemContributions } from '../domain/problem-matchers';
import type { TaskProblems, TaskMonitor } from './task-problems';

export type TaskOwner = ProblemContributions & { id: string; taskDefinitions?: readonly TaskDeclaration[]; activationEvents?: readonly string[] };
type Options = {
  trusted(): boolean;
  workspace(): string | null;
  project?: ProjectTaskOptions;
  problems?: TaskProblems;
  changed(): void;
  activate(owner: string, reason: string): Promise<void>;
  send(owner: string, request: HostTaskRequest): Promise<unknown>;
};
type Registration = TaskProvider;
type Entry = { card: TaskCard } & ({ source: Registration; ticket: number } | { project: ProjectTask });
type Run = { card: TaskRun; id: number; attached?: boolean; watch?: (cwd: string) => TaskMonitor };
const positive = (id: number) => Number.isSafeInteger(id) && id > 0;

/** Only labels and monotonically increasing keys cross into the workbench.
 * Providers keep execution data, substitutions and environment in the host. */
export class TaskService {
  private revision = 0;
  private next = 1;
  private owners = new Set<string>();
  private declarations: { owner: string; type: string; required?: string[] }[] = [];
  private providers = new Set<Registration>();
  private catalog = new Map<number, Entry>();
  private runs = new Map<number, Run>();
  private loading = false;
  private error?: string;
  private generation = 0;
  private configured: ConfiguredTasks;
  private project?: ProjectTaskService;
  constructor(private options: Options) {
    this.configured = new ConfiguredTasks({
      send: options.send, current: source => this.allowed() && this.providers.has(source),
    });
    if (options.project) this.project = new ProjectTaskService({
      resolve: task => this.configured.prepare(task, [...this.providers]),
      activate: async types => {
        const owners = new Map(this.declarations.filter(d => types.has(d.type)).map(d => [d.owner, d.type]));
        await Promise.allSettled([...owners].map(([id, type]) => options.activate(id, 'onTaskType:' + type)));
      },
      ...options.project, trusted: options.trusted, workspace: options.workspace,
      update: (owner, event) => this.apply(owner, event),
      error: message => { this.error = message; this.changed(); },
    });
  }
  async configuredFor(owner: string, types: unknown) {
    const root = this.options.workspace();
    const sources = [...this.providers];
    const generation = this.generation;
    if (!root || !this.options.project || !this.owners.has(owner) || !this.allowed() || !Array.isArray(types) ||
        types.length > taskLimit.providers || !types.every(taskType) ||
        !sources.some(item => item.owner === owner && types.includes(item.type))) return [];
    const { tasks } = await this.options.project.read(root);
    if (this.generation !== generation || root !== this.options.workspace() || !this.allowed()) return [];
    const providers = [...this.providers];
    return tasks.flatMap(task => {
      if (!task.definition || task.depends.length || !types.includes(task.definition.type)) return [];
      const match = this.configured.match(task, providers);
      return match?.source.owner === owner && sources.includes(match.source) ? [match.data] : [];
    });
  }

  runNamed(name: string, signal: AbortSignal) {
    return this.project?.named(name, signal) ?? Promise.resolve(false);
  }

  begin(records: TaskOwner[]) {
    this.generation++;
    this.configured.reset();
    this.project?.reset();
    this.options.problems?.begin(this.project ? [...records, { id: projectTaskOwner,
      problemMatchers: records.flatMap(record => record.problemMatchers ?? []).slice(0, 512),
      problemPatterns: records.flatMap(record => record.problemPatterns ?? []).slice(0, 512),
    }] : records);
    this.owners = new Set(records.map(record => record.id));
    this.declarations = [];
    for (const record of records) {
      const types = new Set(record.taskDefinitions?.map(def => def.type));
      for (const event of record.activationEvents ?? []) {
        if (event.startsWith('onTaskType:')) types.add(event.slice('onTaskType:'.length));
      }
      for (const type of types) if (taskType(type) && this.declarations.length < taskLimit.providers)
        this.declarations.push({ owner: record.id, type,
          required: record.taskDefinitions?.find(item => item.type === type)?.required });
    }
    this.providers.clear();
    this.catalog.clear();
    this.runs.clear();
    this.error = undefined;
    this.loading = false;
    this.changed();
  }
  private changed() { this.revision++; this.options.changed(); }
  private allowed() { return this.options.trusted() && !!this.options.workspace(); }

  snapshot(): TaskSnapshot {
    const allowed = this.allowed();
    const available = allowed && !!(this.project || this.declarations.length || this.providers.size);
    return {
      revision: this.revision, generation: this.generation, available, loading: this.loading, error: allowed ? this.error : undefined,
      tasks: allowed ? Array.from(this.catalog.values(), entry => entry.card) : [],
      runs: allowed ? Array.from(this.runs.values(), entry => ({ ...entry.card })).reverse() : [],
    };
  }

  update(owner: string, data: TaskUpdate) {
    if (owner === projectTaskOwner || !this.owners.has(owner) || !data || typeof data !== 'object' || !this.allowed()) return false;
    if ('run' in data) {
      if (data.kind === 'start' && [...this.runs.values()].some(entry =>
        entry.id === data.run && entry.card.owner === owner && entry.card.ended === undefined)) return false;
      const handled = this.configured.update(owner, data);
      if (handled !== undefined) return handled;
    }
    return this.apply(owner, data);
  }

  private apply(owner: string, data: TaskUpdate) {
    if (!data || !this.allowed()) return false;
    if (data.kind === 'register' || data.kind === 'remove') {
      const { type, registration } = data;
      if (!taskType(type) || !positive(registration)) return false;
      const current = [...this.providers].find(p => p.owner === owner && p.type === type);
      if (data.kind === 'remove') {
        if (current?.registration !== registration) return false;
        this.providers.delete(current);
        for (const [key, entry] of this.catalog) if ('source' in entry && entry.source === current) this.catalog.delete(key);
      } else {
        if (current || this.providers.size >= taskLimit.providers) return false;
        const required = this.declarations.find(d => d.owner === owner && d.type === type)?.required;
        this.providers.add({ owner, type, registration, required });
      }
    } else {
      if (!('run' in data) || !positive(data.run)) return false;
      const active = [...this.runs.values()].filter(run => run.card.ended === undefined);
      const current = active.find(run => run.card.owner === owner && run.id === data.run);
      if (data.kind === 'start') {
        const label = taskLabel(data.label);
        if (current || !label || active.length >= taskLimit.running) return false;
        const key = this.next++;
        const card: TaskRun = { ...label, key, owner, status: 'starting', started: Date.now() };
        const watch = this.options.problems?.start(card, Array.isArray(data.matchers) ? data.matchers : [], count => {
          if (this.runs.get(key)?.card !== card) return;
          if (count === null) this.error = 'No se pudo analizar la salida de la tarea.';
          else card.problems = count;
          this.changed();
        });
        this.runs.set(key, { id: data.run, card, watch });
        this.error = undefined;
      } else if (!current) return false;
      else if (data.kind === 'running') current.card.status = 'running';
      else if (data.kind === 'end') {
        const code = Number.isInteger(data.code) ? data.code : undefined;
        const status = data.cancelled ? 'cancelled' : data.failed || code !== 0 ? 'failed' : 'success';
        Object.assign(current.card, { code, ended: Date.now(), status });
        const past = [...this.runs.values()].filter(run => run.card.ended !== undefined);
        while (past.length > taskLimit.history) this.runs.delete(past.shift()!.card.key);
      } else return false;
    }
    this.changed();
    return true;
  }

  monitor(owner: string, id: number, cwd: string): TaskMonitor | undefined | null {
    const configured = this.configured.find(owner, id);
    if (configured) return this.monitor(projectTaskOwner, configured.project, cwd);
    const entry = [...this.runs.values()].find(run => run.card.owner === owner && run.id === id);
    if (!entry || entry.card.ended !== undefined || entry.attached || !this.allowed()) return null;
    entry.attached = true;
    const watcher = entry.watch?.(cwd);
    entry.watch = undefined;
    return watcher;
  }

  private async refresh() {
    if (this.loading) return false;
    this.loading = true;
    this.error = undefined;
    this.changed();
    const generation = this.owners;
    const valid = () => this.owners === generation && this.allowed();
    try {
      const project = await this.project?.list();
      if (!valid()) return false;
      const pending = new Map(this.declarations.map(item => [item.owner, item.type]));
      const loaded = await Promise.allSettled([...pending].map(([owner, type]) =>
        this.options.activate(owner, 'onTaskType:' + type)));
      if (!valid()) return false;
      const lists = await Promise.allSettled([...this.providers].map(async source => {
        const { owner, type, registration } = source;
        const result = await this.options.send(owner, { action: 'list', registration, type });
        if (!Array.isArray(result)) throw new Error('Proveedor sin respuesta.');
        return { source, offers: result.slice(0, taskLimit.items) as TaskOffer[] };
      }));
      if (!valid()) return false;
      this.catalog.clear();
      for (const item of project?.tasks ?? []) {
        const label = taskLabel(item.label);
        if (!label) continue;
        const key = this.next++;
        this.catalog.set(key, { project: item, card: { ...label, key, owner: projectTaskOwner } });
      }
      if (project?.warnings.length) this.error = project.warnings.join(' ');
      for (const list of lists) {
        if (list.status === 'rejected' || !this.providers.has(list.value.source)) continue;
        const { source, offers } = list.value;
        for (const offer of offers) {
          if (this.catalog.size >= taskLimit.items) break;
          const label = taskLabel(offer);
          if (!label || label.type !== source.type || !positive(offer.ticket)) continue;
          const key = this.next++;
          this.catalog.set(key, { source, ticket: offer.ticket, card: { ...label, key, owner: source.owner } });
        }
      }
      if ([...loaded, ...lists].some(result => result.status === 'rejected'))
        this.error = 'Algún proveedor no pudo cargar sus tareas.';
      return true;
    } finally {
      if (generation === this.owners) { this.loading = false; this.changed(); }
    }
  }

  async request(query: TaskRequest) {
    if (!this.allowed() || !query) return false;
    if (query.action === 'refresh') return this.refresh();
    if (!positive(query.key)) return false;
    const generation = this.owners;
    let sent = false;
    try {
      if (query.action === 'stop') {
        const entry = this.runs.get(query.key);
        if (!entry || entry.card.ended !== undefined) return false;
        if (entry.card.owner === projectTaskOwner) return this.project?.stop(entry.id) ?? false;
        sent = await this.options.send(entry.card.owner, { action: 'stop', run: entry.id }) === true;
      } else if (query.action === 'run') {
        const entry = this.catalog.get(query.key);
        if (this.loading || !entry) return false;
        if ('project' in entry) return this.project?.run(entry.project) ?? false;
        if (!this.providers.has(entry.source)) return false;
        sent = await this.options.send(entry.source.owner,
          { action: 'run', registration: entry.source.registration, ticket: entry.ticket }) === true;
      } else return false;
    } catch { sent = false; }
    if (generation !== this.owners || !this.allowed()) return false;
    if (!sent) {
      this.error = 'La tarea no respondió. Actualiza la lista y vuelve a intentarlo.';
      this.changed();
    }
    return sent;
  }
}
