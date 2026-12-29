import type { ProjectTask } from '../domain/project-tasks';

export type TaskResult = { code?: number; cancelled?: boolean; failed?: boolean };
export type TaskPlan = { task: ProjectTask; children: TaskPlan[] };
export type TaskStep = (task: ProjectTask, ready: () => Promise<boolean>) => Promise<boolean>;

export function selectTask(tasks: ProjectTask[], name: string) {
  const matches = tasks.filter(item => name === '${defaultBuildTask}' ? item.defaultBuild : item.label.name === name);
  if (matches.length !== 1) throw new Error('No hay una tarea de proyecto única con ese nombre.');
  return matches[0];
}

/** Check the entire graph before launching even the first subprocess.
 * Memoize shared dependencies so diamond-shaped plans run them once. */
export function taskPlan(tasks: ProjectTask[], root: ProjectTask, supported: (item: ProjectTask) => boolean): TaskPlan {
  const stack = new Set<ProjectTask>();
  const visited = new Map<ProjectTask, TaskPlan>();
  function visit(task: ProjectTask): TaskPlan {
    if (stack.has(task)) throw new Error('Hay una referencia circular entre las tareas.');
    const known = visited.get(task);
    if (known) return known;
    if (stack.size >= 16 || visited.size + stack.size >= 64) throw new Error('Demasiadas dependencias entre tareas.');
    if (!supported(task)) throw new Error('Falta el proveedor de tareas de tipo ' + task.label.type + '.');
    stack.add(task);
    const children = task.depends.map(name => visit(selectTask(tasks, name)));
    const plan = { task, children };
    stack.delete(task);
    visited.set(task, plan);
    return plan;
  }
  return visit(root);
}

export function runTaskPlan(plan: TaskPlan, signal: AbortSignal, step: TaskStep): Promise<boolean> {
  const jobs = new Map<TaskPlan, Promise<boolean>>();
  function run(item: TaskPlan): Promise<boolean> {
    const known = jobs.get(item);
    if (known) return known;
    if (signal.aborted) return Promise.resolve(false);
    const job = step(item.task, async () => {
      if (item.task.sequential) {
        for (const child of item.children) if (!await run(child)) return false;
        return !signal.aborted;
      }
      const results = await Promise.all(item.children.map(run));
      return results.every(Boolean) && !signal.aborted;
    });
    jobs.set(item, job);
    return job;
  }
  return run(plan);
}
