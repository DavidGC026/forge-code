import type { TaskResult } from './task-plans';
import { projectTaskOwner } from '../domain/project-tasks';
import { TerminalExitReason, type TerminalAction, type TerminalEvent, type TerminalLaunch } from '../domain/terminals';

type Send = (owner: string, request: TerminalAction, signal?: AbortSignal) => Promise<unknown>;

/** Native project tasks share the terminal hub with extensions, but are
 * owned by Forge. No extension is involved in receiving their input. */
export class ProjectTerminal {
  private waiting = new Map<number, (result: TaskResult) => void>();
  constructor(private readonly send: Send) {}

  run(handle: number, options: TerminalLaunch, signal: AbortSignal): Promise<TaskResult> {
    if (signal.aborted || this.waiting.has(handle)) return Promise.resolve({ cancelled: true });
    return new Promise(resolve => {
      const finish = (result: TaskResult) => {
        if (!this.waiting.delete(handle)) return;
        signal.removeEventListener('abort', cancel);
        resolve(result);
      };
      const cancel = () => {
        finish({ cancelled: true });
        void this.send(projectTaskOwner, { action: 'dispose', handle }).catch(() => undefined);
      };
      this.waiting.set(handle, finish);
      signal.addEventListener('abort', cancel, { once: true });
      void this.send(projectTaskOwner, { action: 'create', handle, options, taskRun: handle }, signal)
        .then(result => { if (!result) finish({ failed: true }); }, () => finish({ failed: true }));
    });
  }

  accept(event: TerminalEvent) {
    if (event.kind !== 'exit') return;
    this.waiting.get(event.handle)?.({
      code: event.code, cancelled: event.reason !== TerminalExitReason.Process,
    });
  }
}
