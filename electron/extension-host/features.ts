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
  readonly uris: HostUriHandlers;
  readonly terminals: HostTerminals;
  private testing: HostTesting;
  private tasks: HostTasks;
  constructor(ports: FeaturePorts, trusted: boolean, workspace: string | null = null) {
    this.terminals = new HostTerminals(ports, trusted);
    this.testing = new HostTesting(ports, trusted && !!workspace);
    this.tasks = new HostTasks(ports, this.terminals, trusted ? workspace : null);
    this.auth = new HostAuthentication(ports);
    this.uris = new HostUriHandlers(ports);
    this.scm = new HostScm(ports);
  }

  api(owner: string) {
    return { tests: this.testing.api(owner), tasks: this.tasks.api(owner), scm: this.scm.api(owner), authentication: this.auth.api(owner) };
  }

  accept(owner: string, event: { name: string; payload: unknown }) {
    if (event?.name === 'tests') return this.testing.accept(owner, event.payload as TestRequest);
    if (event?.name === 'tasks') return this.tasks.accept(owner, event.payload as HostTaskRequest);
    if (event?.name === 'terminal') return this.terminals.accept(owner, event.payload as TerminalEvent);
    if (event?.name === 'auth') return this.auth.manage(owner, event.payload as HostManageAuth);
    if (event?.name === 'uri') return this.uris.accept(owner, event.payload as UriDelivery);
    if (event?.name === 'scm') return this.scm.accept(owner, event.payload as HostScmRequest);
    return false;
  }

  release(owner?: string) {
    this.testing.release(owner);
    this.tasks.release(owner);
    this.terminals.release(owner);
    this.auth.release(owner);
    this.uris.release(owner);
    this.scm.release(owner);
  }
}
