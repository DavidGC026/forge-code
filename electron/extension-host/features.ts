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
  constructor(ports: FeaturePorts, trusted: boolean) {
    this.terminals = new HostTerminals(ports, trusted);
    this.auth = new HostAuthentication(ports);
    this.uris = new HostUriHandlers(ports);
    this.scm = new HostScm(ports);
  }

  api(owner: string) {
    return { scm: this.scm.api(owner), authentication: this.auth.api(owner) };
  }

  accept(owner: string, event: { name: string; payload: unknown }) {
    if (event?.name === 'terminal') return this.terminals.accept(owner, event.payload as TerminalEvent);
    if (event?.name === 'auth') return this.auth.manage(owner, event.payload as HostManageAuth);
    if (event?.name === 'uri') return this.uris.accept(owner, event.payload as UriDelivery);
    if (event?.name === 'scm') return this.scm.accept(owner, event.payload as HostScmRequest);
    return false;
  }

  release(owner?: string) {
    this.terminals.release(owner);
    this.auth.release(owner);
    this.uris.release(owner);
    this.scm.release(owner);
  }
}
