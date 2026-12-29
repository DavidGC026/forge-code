import { HostNotebooks } from './notebooks/host';
import type { NotebookRegistry } from './notebook-registry';
import type { BookEvent } from '../extensions/domain/notebook-protocol';
import { HostWebviews } from './webviews';
import type { WebEvent } from '../extensions/domain/webviews';
import { HostDebug, type DebugContext } from './debug/host';
import type { HostDebugRequest } from '../extensions/domain/debug';
import { HostTesting } from './testing';
import type { TestRequest } from '../extensions/domain/testing';
import { HostTasks } from './tasks';
import type { HostTaskRequest } from '../extensions/domain/tasks';
import type { HostScmRequest } from '../extensions/domain/scm';
import type { FeaturePorts } from './feature-ports';
import { HostUriHandlers } from './uri-handlers';
import type { UriDelivery } from '../extensions/domain/extension-uri';
import { HostAuthentication } from './authentication';
import type { HostManageAuth } from '../extensions/domain/authentication';
import { HostTerminals } from './terminals';
import type { TerminalEvent } from '../extensions/domain/terminals';
import { HostScm } from './scm';

export class HostFeatures {
  private auth: HostAuthentication;
  private scm: HostScm;
  readonly books?: HostNotebooks;
  readonly webviews: HostWebviews;
  readonly uris: HostUriHandlers;
  readonly terminals: HostTerminals;
  private debug: HostDebug;
  private testing: HostTesting;
  private tasks: HostTasks;
  constructor(ports: FeaturePorts, trusted: boolean, workspace: string | null = null, context?: DebugContext, registry?: NotebookRegistry) {
    if (registry) this.books = new HostNotebooks(ports, registry);
    this.webviews = new HostWebviews(ports, trusted && !!workspace);
    this.terminals = new HostTerminals(ports, trusted);
    this.debug = new HostDebug(ports, trusted ? workspace : null, context);
    this.testing = new HostTesting(ports, trusted && !!workspace);
    this.tasks = new HostTasks(ports, this.terminals, trusted ? workspace : null);
    this.auth = new HostAuthentication(ports);
    this.uris = new HostUriHandlers(ports);
    this.scm = new HostScm(ports);
  }

  api(owner: string) {
    return {
      notebooks: this.books ? {
        ...this.books.controllers.api(owner),
        createRendererMessaging: (id: string) => this.books!.messaging.create(owner, id),
      } : {},
      tests: this.testing.api(owner), tasks: this.tasks.api(owner), debug: this.debug.api(owner),
      scm: this.scm.api(owner), authentication: this.auth.api(owner),
    };
  }

  accept(owner: string, event: { name: string; payload: unknown }) {
    if (event?.name === 'notebooks') return this.books?.accept(owner, event.payload as BookEvent) ?? false;
    if (event?.name === 'webviews') return this.webviews.accept(owner, event.payload as WebEvent);
    if (event?.name === 'debug') return this.debug.accept(owner, event.payload as HostDebugRequest);
    if (event?.name === 'tests') return this.testing.accept(owner, event.payload as TestRequest);
    if (event?.name === 'tasks') return this.tasks.accept(owner, event.payload as HostTaskRequest);
    if (event?.name === 'terminal') return this.terminals.accept(owner, event.payload as TerminalEvent);
    if (event?.name === 'auth') return this.auth.manage(owner, event.payload as HostManageAuth);
    if (event?.name === 'uri') return this.uris.accept(owner, event.payload as UriDelivery);
    if (event?.name === 'scm') return this.scm.accept(owner, event.payload as HostScmRequest);
    return false;
  }

  release(owner?: string) {
    this.books?.release(owner);
    this.webviews.release(owner);
    this.debug.release(owner);
    this.testing.release(owner);
    this.tasks.release(owner);
    this.terminals.release(owner);
    this.auth.release(owner);
    this.uris.release(owner);
    this.scm.release(owner);
  }
}
