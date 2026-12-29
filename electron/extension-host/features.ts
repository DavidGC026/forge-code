import { PortableFeatures } from './portable-features';
import type { NotebookRegistry } from './notebook-registry';
import { HostWebviews } from './webviews';
import type { WebEvent } from '../extensions/domain/webviews';
import { HostDebug, type DebugContext } from './debug/host';
import type { HostDebugRequest } from '../extensions/domain/debug';
import { HostTasks } from './tasks';
import type { HostTaskRequest } from '../extensions/domain/tasks';
import type { FeaturePorts } from './feature-ports';
import { HostTerminals } from './terminals';
import type { TerminalEvent } from '../extensions/domain/terminals';

export class HostFeatures extends PortableFeatures {
  readonly webviews: HostWebviews;
  readonly terminals: HostTerminals;
  private debug: HostDebug;
  private tasks: HostTasks;
  constructor(ports: FeaturePorts, trusted: boolean, workspace: string | null = null, context?: DebugContext, registry?: NotebookRegistry) {
    super(ports, trusted, workspace, context, registry);
    this.webviews = new HostWebviews(ports, trusted && !!workspace);
    this.terminals = new HostTerminals(ports, trusted);
    this.debug = new HostDebug(ports, trusted ? workspace : null, context);
    this.tasks = new HostTasks(ports, this.terminals, trusted ? workspace : null);
  }

  api(owner: string) {
    return { ...super.api(owner), tasks: this.tasks.api(owner), debug: this.debug.api(owner) };
  }

  accept(owner: string, event: { name: string; payload: unknown }) {
    if (event?.name === 'webviews') return this.webviews.accept(owner, event.payload as WebEvent);
    if (event?.name === 'debug') return this.debug.accept(owner, event.payload as HostDebugRequest);
    if (event?.name === 'tasks') return this.tasks.accept(owner, event.payload as HostTaskRequest);
    if (event?.name === 'terminal') return this.terminals.accept(owner, event.payload as TerminalEvent);
    return super.accept(owner, event);
  }

  release(owner?: string) {
    this.webviews.release(owner);
    this.debug.release(owner);
    this.tasks.release(owner);
    this.terminals.release(owner);
    super.release(owner);
  }
}
