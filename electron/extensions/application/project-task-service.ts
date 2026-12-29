import { setMaxListeners } from 'node:events';
import { taskLimit } from '../domain/tasks';
import { projectTaskOwner, type ProjectCatalog, type ProjectTask } from '../domain/project-tasks';
import type { ConfiguredLaunch } from './configured-tasks';
import type { TaskUpdate } from '../domain/tasks';
import type { TerminalLaunch } from '../domain/terminals';
import { runTaskPlan, selectTask, taskPlan, type TaskResult } from './task-plans';

export type ProjectTaskOptions = {
  read(root: string): Promise<ProjectCatalog>;
  activeFile(): string | null;
  prepare(task: ProjectTask, root: string, file: string | null): TerminalLaunch;
  launch(run: number, launch: TerminalLaunch, signal: AbortSignal): Promise<TaskResult>;
};
type Options = ProjectTaskOptions & {
  workspace(): string | null;
  trusted(): boolean;
  activate(types: Set<string>): Promise<void>;
  resolve(task: ProjectTask): ConfiguredLaunch | undefined;
  update(owner: string, event: TaskUpdate): boolean;
  error(message: string): void;
};

export class ProjectTaskService {
  private next = 1;
  private live = new Map<number, AbortController>();
  private catalog?: { root: string; tasks: ProjectTask[] };
  private generation = 0;
  constructor(private options: Options) {}

  reset() {
    this.generation++;
    this.catalog = undefined;
    for (const source of new Set(this.live.values())) source.abort();
    this.live.clear();
  }

  async list() {
    const root = this.options.workspace();
    if (!root || !this.options.trusted()) return;
    const generation = this.generation;
    const catalog = await this.options.read(root);
    if (generation !== this.generation || !this.options.trusted() || this.options.workspace() !== root) return;
    this.catalog = { root, tasks: catalog.tasks };
    return catalog;
  }

  stop(run: number) {
    const source = this.live.get(run);
    if (!source || source.signal.aborted) return false;
    source.abort();
    return true;
  }

  /** A label lookup from the debugger always reads the current task file.
   * A click uses the private offer behind the displayed task, never a
   * command passed in a renderer request. */
  async named(label: string, signal: AbortSignal) {
    const root = this.options.workspace();
    const generation = this.generation;
    if (!root || !this.options.trusted() || signal.aborted) return false;
    const { tasks } = await this.options.read(root);
    if (this.generation !== generation || signal.aborted) return false;
    try {
      const target = selectTask(tasks, label);
      const types = new Set<string>();
      taskPlan(tasks, target, item => {
        if (item.definition) types.add(item.label.type);
        return true;
      });
      if (types.size) await this.options.activate(types);
      if (this.generation !== generation || signal.aborted) return false;
      return await this.start({ tasks, root }, target, signal);
    } catch { return false; }
  }

  run(task: ProjectTask) {
    const catalog = this.catalog;
    if (!catalog || !catalog.tasks.includes(task)) return false;
    try {
      void this.start(catalog, task).catch(() => undefined);
      return true;
    } catch (error) {
      this.options.error((error as Error).message);
      return false;
    }
  }

  private start(catalog: { root: string; tasks: ProjectTask[] }, task: ProjectTask, outer?: AbortSignal) {
    const { tasks, root } = catalog;
    const generation = this.generation;
    const valid = () => generation === this.generation && this.options.trusted() && this.options.workspace() === root;
    if (!valid()) throw new Error('La carpeta de la tarea cambió.');
    const file = this.options.activeFile();
    const launches = new Map<ProjectTask, TerminalLaunch>();
    const configured = new Map<ProjectTask, ConfiguredLaunch>();
    const plan = taskPlan(tasks, task, value => {
      if (value.command) launches.set(value, this.options.prepare(value, root, file));
      if (value.definition) {
        const resolved = this.options.resolve(value);
        if (!resolved) return false;
        configured.set(value, resolved);
      }
      return true;
    });
    const source = new AbortController();
    const { signal } = source;
    setMaxListeners(taskLimit.running + 1, signal);
    const stop = () => source.abort();
    outer?.addEventListener('abort', stop, { once: true });
    const send = (update: TaskUpdate) => valid() && this.options.update(projectTaskOwner, update);
    return runTaskPlan(plan, signal, async (item, ready) => {
      const run = this.next++;
      if (!send({ kind: 'start', run, label: item.label, matchers: item.matches })) {
        if (valid()) this.options.error('Se alcanzó el límite de tareas en curso.');
        return false;
      }
      this.live.set(run, source);
      let result: TaskResult = { failed: true };
      try {
        if (await ready() && valid() && !signal.aborted) {
          const launch = launches.get(item);
          send({ kind: 'running', run });
          const provider = configured.get(item);
          result = provider ? await provider(run, signal)
            : launch ? await this.options.launch(run, launch, signal) : { code: 0 };
          if (result.cancelled) stop();
        }
      } catch { result = { failed: true }; }
      finally {
        this.live.delete(run);
        if (signal.aborted) result.cancelled = true;
        send({ kind: 'end', run, ...result });
      }
      return valid() && !result.failed && !result.cancelled && result.code === 0;
    }).finally(() => outer?.removeEventListener('abort', stop));
  }
}
