import type { ProjectTask } from '../domain/project-tasks';
import type { ConfiguredTask, HostTaskRequest, TaskUpdate } from '../domain/tasks';
import type { TaskResult } from './task-plans';

export type TaskRegistration = { owner: string; type: string; registration: number };
export type TaskProvider = TaskRegistration & { required?: readonly string[] };
export type ConfiguredLaunch = (run: number, signal: AbortSignal) => Promise<TaskResult>;
type Pending = {
  source: TaskRegistration;
  project: number;
  host?: number;
  finish(result: TaskResult): void;
};
type Options = {
  send(owner: string, payload: HostTaskRequest): Promise<unknown>;
  current(source: TaskRegistration): boolean;
};

/** A configured task has one row in the project plan. Correlate its
 * execution in the owning provider with that row, even for a fast exit
 * arriving before the response to the original request. */
export class ConfiguredTasks {
  private waiting = new Map<number, Pending>();
  constructor(private options: Options) {}

  reset() {
    for (const item of this.waiting.values()) item.finish({ cancelled: true });
  }

  find(owner: string, run: number) {
    return [...this.waiting.values()].find(item => item.source.owner === owner && item.host === run);
  }

  update(owner: string, event: TaskUpdate): boolean | undefined {
    if (!('run' in event) || !Number.isSafeInteger(event.run) || event.run <= 0) return false;
    if (event.kind === 'start' && event.projectRun !== undefined) {
      const item = this.waiting.get(event.projectRun);
      if (!item || item.source.owner !== owner || item.host || !this.options.current(item.source) ||
          item.source.type !== event.label?.type || this.find(owner, event.run)) return false;
      item.host = event.run;
      return true;
    }
    const item = this.find(owner, event.run);
    if (!item) return;
    if (event.kind === 'end') {
      item.finish({ code: event.code, cancelled: event.cancelled === true, failed: event.failed === true });
      return true;
    }
    return event.kind === 'running';
  }

  match(task: ProjectTask, sources: TaskProvider[]) {
    const { definition, label, matches, reveal, focus } = task;
    if (!definition) return;
    const choices = sources.filter(item => item.type === definition.type);
    if (choices.length !== 1) return;
    const [source] = choices;
    if (source.required?.some(key => !Object.prototype.hasOwnProperty.call(definition, key))) return;
    return { source, data: { definition, label, matches, reveal, focus } };
  }

  prepare(task: ProjectTask, sources: TaskProvider[]): ConfiguredLaunch | undefined {
    const match = this.match(task, sources);
    if (match) return (run, signal) => this.launch(match.source, match.data, run, signal);
  }

  private launch(source: TaskRegistration, task: ConfiguredTask, project: number, signal: AbortSignal): Promise<TaskResult> {
    if (signal.aborted || !this.options.current(source) || this.waiting.has(project))
      return Promise.resolve({ failed: true });
    const { owner, registration } = source;
    return new Promise(resolve => {
      const finish = (result: TaskResult) => {
        if (this.waiting.get(project) !== item) return;
        this.waiting.delete(project);
        signal.removeEventListener('abort', cancel);
        resolve(result);
      };
      const item: Pending = { source, project, finish };
      const cancel = () => {
        finish({ cancelled: true });
        if (item.host) void this.options.send(owner, { action: 'stop', run: item.host }).catch(() => undefined);
      };
      this.waiting.set(project, item);
      signal.addEventListener('abort', cancel, { once: true });
      const fail = () => {
        if (this.waiting.get(project) !== item) return;
        finish({ failed: true });
        if (item.host) void this.options.send(owner, { action: 'stop', run: item.host }).catch(() => undefined);
      };
      void this.options.send(owner, { action: 'configured', registration, task, projectRun: project })
        .then(value => { if (value !== true || !item.host) fail(); }, fail);
    });
  }
}
