import { RpcError } from '../domain/rpc-protocol';
import {
  DIAGNOSTICS_PER_FILE, sanitizeDiagnostic,
  type DiagnosticUpdate, type DiagnosticGroup, type DiagnosticsSnapshot,
} from '../domain/diagnostics';

interface Ports {
  changed(): void;
  version(uri: string): number | null;
  authorise(owner: string, uri: string): Promise<unknown>;
}

export class DiagnosticService {
  private owners = new Set<string>();
  private readonly groups = new Map<string, DiagnosticGroup>();
  private readonly pending = new Map<string, symbol>();
  private revision = 0;
  private count = 0;
  private characters = 0;
  constructor(private readonly ports: Ports) {}

  begin(owners: readonly string[]) {
    this.owners = new Set(owners);
    this.pending.clear();
    if (!this.groups.size) return;
    this.groups.clear();
    this.count = this.characters = 0;
    this.changed();
  }

  snapshot(): DiagnosticsSnapshot {
    return { revision: this.revision, groups: [...this.groups.values()] };
  }

  private changed() {
    this.revision++;
    this.ports.changed();
  }

  private remove(key: string) {
    this.pending.delete(key);
    const previous = this.groups.get(key);
    if (!previous) return false;
    this.count -= previous.items.length;
    this.characters -= previous.items.reduce((size, item) => size + item.message.length, 0);
    this.groups.delete(key);
    return true;
  }

  release(owner: string) {
    this.owners.delete(owner);
    for (const key of this.pending.keys()) if (key.startsWith(owner + '\n')) this.pending.delete(key);
    let changed = false;
    for (const [key, group] of this.groups) if (group.owner === owner && this.remove(key)) changed = true;
    if (changed) this.changed();
  }

  invalidate(uri: string) {
    let changed = false;
    for (const owner of this.owners) if (this.remove(owner + '\n' + uri)) changed = true;
    if (changed) this.changed();
  }

  async publish(owner: string, input: unknown) {
    const update = input as DiagnosticUpdate;
    if (!this.owners.has(owner) || !update || typeof update.uri !== 'string' || !update.uri ||
        update.uri.length > 8192 || !Array.isArray(update.items) || update.items.length > DIAGNOSTICS_PER_FILE ||
        (update.version !== null && !Number.isSafeInteger(update.version))) {
      throw new RpcError('INVALID_PAYLOAD', 'Colección de diagnósticos inválida.');
    }
    const { uri, version } = update;
    if (this.ports.version(uri) !== version) return false;
    const key = owner + '\n' + uri;
    if (!update.items.length) {
      if (this.remove(key)) this.changed();
      return true;
    }
    if (this.pending.size > 2048) return false;
    const token = Symbol();
    this.pending.set(key, token);
    try {
      // The panel makes paths clickable. An extension cannot turn a marker
      // into an instruction to open an unapproved file.
      await this.ports.authorise(owner, uri);
      if (this.pending.get(key) !== token || this.ports.version(uri) !== version) return false;
      const changed = this.remove(key);
      const items: DiagnosticGroup['items'] = [];
      for (const raw of update.items) {
        const item = sanitizeDiagnostic(raw);
        if (!item) continue;
        if (this.count >= 10_000 || this.characters + item.message.length > 2_000_000) break;
        items.push(item);
        this.count++;
        this.characters += item.message.length;
      }
      if (items.length) this.groups.set(key, { owner, uri, version, items });
      if (changed || items.length) this.changed();
      return true;
    } finally {
      if (this.pending.get(key) === token) this.pending.delete(key);
    }
  }
}
