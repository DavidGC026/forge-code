import path from 'node:path';
import { asExtension } from './owner';
import { Uri, CancellationError, CancellationTokenSource, Disposable, EventEmitter, type CancellationToken } from './vscode-api/primitives';
import { Task, TaskRevealKind, CustomExecution } from './vscode-api/task-types';
import { taskLaunch } from './task-launch';
import type { FeaturePorts } from './feature-ports';
import type { HostTerminals } from './terminals';
import { TerminalExitReason } from '../extensions/domain/terminals';
import {
  taskLabel, taskLimit, taskType, type HostTaskRequest, type ConfiguredTask, type TaskOffer, type TaskUpdate,
} from '../extensions/domain/tasks';

type Result<T> = T | undefined | null | PromiseLike<T | undefined | null>;
type Provider = {
  provideTasks(token: CancellationToken): Result<Task[]>;
  resolveTask?(task: Task, token: CancellationToken): Result<Task>;
};
type Registration = { type: string; key: number; provider: Provider; offers: Map<number, Task>; revision: number };
type Execution = { task: Task; terminate(): void };
type Lifecycle = { execution: Execution };

function label(task: Task) {
  return taskLabel({
    type: task?.definition?.type, name: task?.name, source: task?.source, group: task?.group?.id, detail: task?.detail,
  });
}

class TaskGroup {
  private opened = new EventEmitter<Lifecycle>();
  private ended = new EventEmitter<Lifecycle>();
  private started = new EventEmitter<Lifecycle & { processId: number }>();
  private closed = new EventEmitter<Lifecycle & { exitCode?: number }>();
  private providers = new Map<string, Registration>();
  private runs = new Map<number, Execution>();
  private tokens = new Set<CancellationTokenSource>();
  private disposed = false;
  constructor(private owner: string, private ports: FeaturePorts, private terminals: HostTerminals,
    private workspace: string | null, private next: () => number) {}

  api() {
    const group = this;
    return {
      onDidStartTask: this.opened.event, onDidEndTask: this.ended.event,
      onDidStartTaskProcess: this.started.event, onDidEndTaskProcess: this.closed.event,
      get taskExecutions() { return [...group.runs.values()]; },
      registerTaskProvider: (type: string, provider: Provider) => this.register(type, provider),
      fetchTasks: (filter?: { type?: string; version?: string }) => this.fetch(filter),
      executeTask: (task: Task) => this.execute(task),
    };
  }

  private check() {
    if (!this.workspace || this.disposed) throw new Error('Las tareas requieren una carpeta local de confianza.');
  }
  private send(data: TaskUpdate) { return this.ports.send(this.owner, 'tasks', data); }
  private notify(data: TaskUpdate) {
    void this.send(data).catch(() => this.ports.warn(this.owner, 'No se pudo actualizar el estado de una tarea.'));
  }
  private register(type: string, provider: Provider) {
    if (this.disposed || !taskType(type) || typeof provider?.provideTasks !== 'function' ||
        this.providers.has(type) || this.providers.size >= taskLimit.providers) throw new Error('Proveedor de tareas inválido o repetido.');
    const key = this.next();
    const entry: Registration = { type, key, provider, offers: new Map(), revision: 0 };
    this.providers.set(type, entry);
    this.notify({ kind: 'register', type, registration: key });
    return new Disposable(() => {
      if (this.providers.get(type) !== entry) return;
      this.providers.delete(type);
      this.notify({ kind: 'remove', type, registration: key });
    });
  }

  private async call<T>(fn: (token: CancellationToken) => Result<T>) {
    this.check();
    const source = new CancellationTokenSource();
    this.tokens.add(source);
    const timeout = setTimeout(() => source.cancel(), 10000);
    try {
      const stopped = new Promise<never>((_, reject) =>
        source.token.onCancellationRequested(() => reject(new CancellationError())));
      return await Promise.race([asExtension(this.owner, () => fn(source.token)), stopped]);
    } finally {
      clearTimeout(timeout);
      this.tokens.delete(source);
      source.dispose();
    }
  }
  private async list(entry: Registration) {
    const tasks = await this.call(token => entry.provider.provideTasks(token));
    if (!Array.isArray(tasks) || this.providers.get(entry.type) !== entry) return [];
    return tasks.slice(0, taskLimit.items).filter(task => label(task)?.type === entry.type);
  }

  private configured(value: ConfiguredTask) {
    const folder = { uri: Uri.file(this.workspace!), index: 0, name: path.basename(this.workspace!) };
    const task = new Task(value.definition, folder, value.label.name, value.label.source, undefined, value.matches);
    task.detail = value.label.detail;
    if (value.label.group) task.group = { id: value.label.group };
    task.presentationOptions = { reveal: value.reveal ? TaskRevealKind.Always : TaskRevealKind.Never, focus: value.focus };
    return task;
  }

  private async fetch(filter?: { type?: string; version?: string }) {
    this.check();
    if (filter?.version && filter.version !== '2.0.0') return [];
    const entries = [...this.providers.values()].filter(entry => !filter?.type || filter.type === entry.type);
    const owners = entries.filter(entry => entry.provider.resolveTask);
    const configured = owners.length
      ? this.ports.send(this.owner, 'tasks.configured', owners.map(entry => entry.type)).catch(() => []) : [];
    const [project, provided] = await Promise.all([configured, Promise.all(entries.map(entry => this.list(entry)))]);
    this.check();
    const tasks: Task[] = [];
    if (Array.isArray(project)) for (const value of project.slice(0, taskLimit.items)) {
      const active = this.providers.get(value.definition?.type);
      if (active && owners.includes(active)) tasks.push(this.configured(value));
    }
    return [...tasks, ...provided.flat()].slice(0, taskLimit.items);
  }

  async accept(query: HostTaskRequest) {
    this.check();
    if (query?.action === 'stop') {
      const current = this.runs.get(query.run);
      current?.terminate();
      return !!current;
    }
    const entry = [...this.providers.values()].find(item => item.key === query?.registration);
    if (!entry) return false;
    if (query.action === 'list' && query.type === entry.type) {
      const revision = ++entry.revision;
      const tasks = await this.list(entry);
      if (revision !== entry.revision) return [];
      entry.offers.clear();
      const result: TaskOffer[] = [];
      for (const task of tasks) {
        const ticket = this.next();
        result.push({ ...label(task)!, ticket });
        entry.offers.set(ticket, task);
      }
      return result;
    }
    if (query.action === 'configured') {
      if (!entry.provider.resolveTask || query.task.definition.type !== entry.type) return false;
      await this.execute(this.configured(query.task), entry, query.projectRun);
      return true;
    }
    if (query.action !== 'run') return false;
    const task = entry.offers.get(query.ticket);
    if (!task || task.definition?.type !== entry.type) return false;
    await this.execute(task, entry);
    return true;
  }

  private async execute(input: Task, entry = this.providers.get(input?.definition?.type), projectRun?: number): Promise<Execution> {
    this.check();
    const original = input?.definition;
    const task = !input?.execution && entry?.provider.resolveTask
      ? await this.call(token => entry.provider.resolveTask!(input, token)) : input;
    this.check();
    if (projectRun && (task?.definition !== original || task?.isBackground))
      throw new Error('La definición no se puede ejecutar en este plan.');
    if (!task?.execution || (entry && (this.providers.get(entry.type) !== entry || task.definition?.type !== entry.type)))
      throw new Error('No se pudo resolver la tarea.');
    const display = label(task);
    if (!display || this.runs.size >= taskLimit.running) throw new Error('La tarea no está disponible.');
    const run = this.next();
    const matchers = Array.isArray(task.problemMatchers)
      ? task.problemMatchers.filter(item => typeof item === 'string' && item.length <= 128).slice(0, 16) : [];
    if (!await this.send({ kind: 'start', run, label: display, matchers, ...(projectRun && { projectRun }) })) throw new Error('Tarea rechazada.');
    let terminal: ReturnType<HostTerminals['createTaskTerminal']> | undefined;
    let watcher: Disposable | undefined;
    let processStarted = false;
    let cancelled = false;
    const execution: Execution = {
      task, terminate: () => {
        if (cancelled || !this.runs.has(run)) return;
        cancelled = true;
        if (terminal) terminal.dispose();
        else finish();
      },
    };
    const finish = (code?: number, failed = false) => {
      if (!this.runs.delete(run)) return;
      watcher?.dispose();
      if (processStarted) this.closed.fire({ execution, exitCode: code });
      this.ended.fire({ execution });
      this.notify({ kind: 'end', run, code, cancelled, failed });
    };
    this.runs.set(run, execution);
    try {
      this.check();
      this.opened.fire({ execution });
      if (cancelled) return execution;
      const launch = await this.call(() => taskLaunch(task, this.workspace!));
      if (!launch || (task.execution instanceof CustomExecution && !launch.pty)) throw new Error('Pseudoterminal inválida.');
      if (cancelled || this.disposed) { launch.pty?.close(); return execution; }
      terminal = this.terminals.createTaskTerminal(this.owner, launch, run);
      const done = (ended: typeof terminal) => {
        const status = ended?.exitStatus;
        if (!status) return;
        if (status.reason === TerminalExitReason.User || status.reason === TerminalExitReason.Extension) cancelled = true;
        finish(status.code, status.reason === TerminalExitReason.Unknown);
      };
      const ready = terminal.processId.then(pid => {
        if (!this.runs.has(run) || cancelled) return;
        if (pid) { processStarted = true; this.started.fire({ execution, processId: pid }); }
        this.notify({ kind: 'running', run });
      });
      watcher = this.terminals.api(this.owner).onDidCloseTerminal(ended => {
        if (ended === terminal) void ready.then(() => done(ended));
      });
      if (task.presentationOptions?.reveal !== TaskRevealKind.Never) terminal.show(!task.presentationOptions?.focus);
      return execution;
    } catch (error) {
      finish(undefined, true);
      throw error;
    }
  }

  dispose() {
    this.disposed = true;
    for (const source of this.tokens) source.cancel();
    for (const run of this.runs.values()) run.terminate();
    this.providers.clear();
    for (const events of [this.opened, this.ended, this.started, this.closed]) events.dispose();
  }
}

export class HostTasks {
  private groups = new Map<string, TaskGroup>();
  private next = 1;
  constructor(private ports: FeaturePorts, private terminals: HostTerminals, private workspace: string | null) {}
  api(owner: string) {
    let group = this.groups.get(owner);
    if (!group) {
      group = new TaskGroup(owner, this.ports, this.terminals, this.workspace, () => this.next++);
      this.groups.set(owner, group);
    }
    return group.api();
  }
  accept(owner: string, query: HostTaskRequest) {
    return asExtension(owner, () => this.groups.get(owner)?.accept(query) ?? false);
  }
  release(owner?: string) {
    for (const [id, group] of this.groups) if (!owner || owner === id) {
      group.dispose();
      this.groups.delete(id);
    }
  }
}
