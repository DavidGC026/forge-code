import type { HostScmRequest } from '../extensions/domain/scm';
import type { FeaturePorts } from './feature-ports';
import { HostUriHandlers } from './uri-handlers';
import type { UriDelivery } from '../extensions/domain/extension-uri';
import { HostScm } from './scm';

export class HostFeatures {
  private scm: HostScm;
  readonly uris: HostUriHandlers;
  constructor(ports: FeaturePorts) {
    this.uris = new HostUriHandlers(ports);
    this.scm = new HostScm(ports);
  }

  api(owner: string) { return { scm: this.scm.api(owner) }; }

  accept(owner: string, event: { name: string; payload: unknown }) {
    if (event?.name === 'uri') return this.uris.accept(owner, event.payload as UriDelivery);
    if (event?.name === 'scm') return this.scm.accept(owner, event.payload as HostScmRequest);
    return false;
  }

  release(owner?: string) {
    this.uris.release(owner);
    this.scm.release(owner);
  }
}
