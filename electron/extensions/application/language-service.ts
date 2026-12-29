import type {
  HostProviderQuery, ProviderChange, ProviderOutput, ProviderQuery, ProviderSnapshot, RegisteredProvider,
} from '../domain/providers';
import { providerDefinition, validInput, validOutput } from '../domain/provider-validation';
import { RpcError } from '../domain/rpc-protocol';

interface Ports {
  version(uri: string): number | undefined;
  request(owner: string, query: HostProviderQuery): Promise<ProviderOutput | null>;
  cancel(owner: string, requestId: number): void;
  changed(): void;
}
type Active = { requestId: number; uri: string; sender: number; provider: RegisteredProvider };

export class LanguageService {
  private owners = new Set<string>();
  private key = 1;
  private ticket = 1;
  private revision = 0;
  private registrations = new Map<number, RegisteredProvider>();
  private pending = new Map<string, Active>();

  constructor(private readonly ports: Ports) {}

  begin(owners: readonly string[]) {
    this.owners = new Set(owners);
    this.cancelWhere(() => true);
    if (this.registrations.size) {
      this.registrations.clear();
      this.changed();
    }
  }

  snapshot(): ProviderSnapshot {
    return { revision: this.revision, providers: [...this.registrations.values()] };
  }
  private changed() { this.revision++; this.ports.changed(); }

  update(owner: string, change: ProviderChange) {
    if (!this.owners.has(owner)) throw new RpcError('CANCELLED', 'Extensión fuera de la generación.');
    const owned = [...this.registrations.values()].filter(p => p.owner === owner);
    if (change?.op === 'dispose') {
      const provider = owned.find(p => p.id === change.id);
      if (!provider) return;
      this.registrations.delete(provider.key);
      this.cancelWhere(entry => entry.provider === provider);
      this.changed();
      return;
    }
    if (change?.op !== 'register' || owned.length >= 256 || this.registrations.size >= 1024) {
      throw new RpcError('INVALID_PAYLOAD', 'Registro de lenguaje inválido.');
    }
    const def = providerDefinition(change.definition);
    if (owned.some(p => p.id === def.id)) throw new RpcError('INVALID_PAYLOAD', 'Registro de lenguaje repetido.');
    const key = this.key++;
    this.registrations.set(key, { ...def, key, owner });
    this.changed();
  }

  private cancelWhere(test: (entry: Active) => boolean) {
    for (const [key, entry] of this.pending) if (test(entry)) this.abort(key);
  }

  private abort(key: string) {
    const entry = this.pending.get(key);
    if (!entry) return;
    this.pending.delete(key);
    this.ports.cancel(entry.provider.owner, entry.requestId);
  }
  cancel(sender: number, requestId: number) { this.abort(sender + '/' + requestId); }
  close(sender: number) { this.cancelWhere(entry => entry.sender === sender); }
  invalidate(uri: string) { this.cancelWhere(entry => entry.uri === uri); }

  async provide(sender: number, query: ProviderQuery): Promise<ProviderOutput | null> {
    const provider = this.registrations.get(query?.key);
    if (!provider || this.pending.size >= 128 || !Number.isSafeInteger(query.requestId) ||
        !Number.isSafeInteger(query.version) || typeof query.uri !== 'string' ||
        !validInput(provider.kind, query.input)) return null;
    const { uri, version, input } = query;
    const key = sender + '/' + query.requestId;
    if (this.pending.has(key) || this.ports.version(uri) !== version) return null;
    const requestId = this.ticket++;
    const entry: Active = { requestId, uri, sender, provider };
    this.pending.set(key, entry);
    try {
      const output = await this.ports.request(provider.owner, { id: provider.id, requestId, uri, version, input });
      if (this.pending.get(key) !== entry || this.ports.version(uri) !== version ||
          !validOutput(provider.kind, output) || JSON.stringify(output).length > 4 * 1024 * 1024) return null;
      return output;
    } catch {
      // A timeout still needs to cancel the extension's work.
      if (this.pending.get(key) === entry) this.abort(key);
      return null;
    } finally {
      if (this.pending.get(key) === entry) this.pending.delete(key);
    }
  }
}
