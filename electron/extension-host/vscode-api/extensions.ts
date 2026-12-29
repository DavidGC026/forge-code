import type { ExtensionHostDescriptor } from '../../extensions/domain/rpc-protocol';
import { RpcError } from '../../extensions/domain/rpc-protocol';
import { currentExtension } from '../owner';
import type { OwnedEvents } from './owned-events';
import { ExtensionKind } from './enums';
import { EventEmitter, Uri } from './primitives';

type State = {
  descriptor: ExtensionHostDescriptor;
  status: string;
  exports: unknown;
};

type Metadata = Record<string, unknown>;
export type ReadPackage = (directory: string) => Metadata | undefined;

type Entry = {
  id: string;
  extensionPath: string;
  extensionUri: Uri;
  extensionKind: number;
  packageJSON: Metadata;
  isActive: boolean;
  exports: unknown;
  activate(): Promise<unknown>;
};

/** Views over the descriptors admitted to this process. Disabled extensions,
 * packages in other hosts and their exports never cross this boundary. */
export class ExtensionDirectory {
  private readonly items = new Map<string, Entry>();
  private readonly changes = new EventEmitter<void>();
  private readonly waiting = new Map<string, Map<string, number>>();

  constructor(
    private readonly events: OwnedEvents,
    private readonly activate: (id: string) => Promise<unknown>,
    private readonly read?: ReadPackage,
  ) {}

  reset(states: Iterable<State>) {
    this.items.clear();
    this.waiting.clear();
    for (const state of states) {
      const { id, version, dir, target, main } = state.descriptor;
      let cached: Metadata | undefined;
      const data = () => cached ??= this.read?.(dir) ?? {
        publisher: id.split('.')[0], name: id.slice(id.indexOf('.') + 1), version, main,
      };
      const entry: Entry = Object.freeze({
        id, extensionPath: dir, extensionUri: Uri.file(dir),
        get packageJSON() { return data(); },
        get extensionKind() {
          const kind = data().extensionKind;
          return target !== 'ssh' && (Array.isArray(kind) ? kind[0] : kind) === 'ui'
            ? ExtensionKind.UI : ExtensionKind.Workspace;
        },
        get isActive() { return state.status === 'active'; },
        get exports() { return state.status === 'active' ? state.exports : undefined; },
        activate: async () => {
          if (this.get(id) !== entry) throw new RpcError('CANCELLED', 'La extensión ya no está disponible.');
          if (!entry.isActive) await this.request(currentExtension(), id);
          return entry.exports;
        },
      });
      this.items.set(id.toLowerCase(), entry);
    }
    this.changes.fire();
  }

  get(id: string) {
    return typeof id === 'string' ? this.items.get(id.toLowerCase()) : undefined;
  }

  api(owner: string) {
    const entries = this.items;
    return {
      getExtension: (id: string) => this.get(id),
      get all() { return Object.freeze([...entries.values()]); },
      onDidChange: this.events.wrap(owner, this.changes.event),
    };
  }

  private reaches(start: string, target: string) {
    const seen = new Set<string>(), stack = [start];
    while (stack.length) {
      const next = stack.pop()!;
      if (next === target) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      for (const child of this.waiting.get(next)?.keys() ?? []) stack.push(child);
    }
    return false;
  }

  private async request(caller: string | undefined, id: string) {
    if (!caller) return this.activate(id);
    if (this.reaches(id, caller)) throw new RpcError('ACTIVATION_FAILED', 'Ciclo de activación entre extensiones.');
    const edges = this.waiting.get(caller) ?? new Map<string, number>();
    this.waiting.set(caller, edges);
    edges.set(id, (edges.get(id) ?? 0) + 1);
    try { await this.activate(id); }
    finally {
      const count = edges.get(id)! - 1;
      if (count) edges.set(id, count);
      else edges.delete(id);
      if (!edges.size && this.waiting.get(caller) === edges) this.waiting.delete(caller);
    }
  }
}
