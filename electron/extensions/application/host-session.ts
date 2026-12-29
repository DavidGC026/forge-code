import type { ExtensionHost, ExtensionHostState } from './ports/extension-host';

/** Serialize changes to the descriptor set. Trust changes invalidate a
 * generation immediately, even while its shutdown RPC is still in flight. */
export class HostSession {
  private barrier: Promise<void> = Promise.resolve();
  private revision = 0;
  private initialized = -1;
  private closed = false;

  constructor(
    private readonly host: Pick<ExtensionHost, 'start' | 'restart' | 'stop' | 'state'>,
    private readonly hasExtensions: () => boolean,
    private readonly invalidate: () => void,
  ) {}

  /** Called when main builds a handshake, including automatic crash recovery. */
  initializing() {
    this.initialized = this.revision;
  }

  get current() {
    return !this.closed && this.initialized === this.revision;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.barrier.then(operation);
    this.barrier = next.then(() => undefined, () => undefined);
    return next;
  }

  async settled(): Promise<void> {
    let pending;
    do {
      pending = this.barrier;
      await pending;
    } while (pending !== this.barrier);
  }

  start(): Promise<ExtensionHostState> {
    this.closed = false;
    const revision = this.revision;
    return this.enqueue(async () => {
      if (revision !== this.revision || !this.hasExtensions() || this.host.state.status === 'disabled') {
        return this.host.state;
      }
      return this.host.start();
    });
  }

  refresh(reason: string, manual = false): Promise<ExtensionHostState> {
    const revision = ++this.revision;
    this.invalidate();
    return this.enqueue(async () => {
      if (this.closed || revision !== this.revision) return this.host.state;
      if (manual) return this.host.restart(reason);
      if (this.host.state.status === 'disabled') return this.host.state;
      if (this.host.state.status !== 'stopped') await this.host.stop(reason);
      if (revision !== this.revision || !this.hasExtensions()) return this.host.state;
      return this.host.start();
    });
  }

  stop(reason: string) {
    this.closed = true;
    this.revision++;
    this.invalidate();
    return this.enqueue(() => this.host.stop(reason));
  }
}
