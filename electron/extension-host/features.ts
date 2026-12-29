import type { HostScmRequest } from '../extensions/domain/scm';
import type { FeaturePorts } from './feature-ports';
import { HostScm } from './scm';

export class HostFeatures {
  private scm: HostScm;
  constructor(ports: FeaturePorts) {
    this.scm = new HostScm(ports);
  }

  api(owner: string) { return { scm: this.scm.api(owner) }; }

  accept(owner: string, event: { name: string; payload: unknown }) {
    if (event?.name === 'scm') return this.scm.accept(owner, event.payload as HostScmRequest);
    return false;
  }

  release(owner?: string) { this.scm.release(owner); }
}
