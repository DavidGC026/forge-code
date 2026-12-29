import type {
  ActionQuery, HostProviderQuery, ProviderChange, ProviderOutput, ProviderQuery, ProviderSnapshot, RegisteredProvider,
} from '../domain/providers';
import { providerDefinition, validInput, validOutput } from '../domain/provider-validation';
import { safeWebLink, type Link } from '../domain/document-features';
import { locationKinds, type LocationKind, type RevealQuery, type Target } from '../domain/navigation';
import { RpcError } from '../domain/rpc-protocol';

interface Ports {
  canPaste?(owner: string): boolean;
  version(uri: string): number | undefined;
  request(owner: string, query: HostProviderQuery): Promise<ProviderOutput | null>;
  cancel(owner: string, requestId: number): void;
  confirmWebLink?(owner: string, target: string): Promise<boolean>;
  authorise?(owner: string, target: string): Promise<string>;
  invoke?(owner: string, id: number, handle: number): Promise<unknown>;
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
  private targets = new Map<string, Active & { version: number; target: string }>();
  private details = new Map<string, Active & { version: number }>();
  private actions = new Map<number, Active & { version: number }>();

  constructor(private readonly ports: Ports) {}

  begin(owners: readonly string[]) {
    this.owners = new Set(owners);
    this.cancelWhere(() => true);
    if (this.registrations.size) {
      this.registrations.clear();
      this.changed();
    }
  }

  release(owner: string) {
    this.owners.delete(owner);
    this.cancelWhere(entry => entry.provider.owner === owner);
    const size = this.registrations.size;
    for (const [key, item] of this.registrations) if (item.owner === owner) this.registrations.delete(key);
    if (size !== this.registrations.size) this.changed();
  }

  snapshot(): ProviderSnapshot {
    const providers = [...this.registrations.values()].filter(provider =>
      provider.kind !== 'paste' || this.ports.canPaste?.(provider.owner));
    return { revision: this.revision, providers };
  }
  registered(owner: string, id: number, kind: RegisteredProvider['kind']) {
    return [...this.registrations.values()].some(p => p.owner === owner && p.id === id && p.kind === kind);
  }

  private changed() { this.revision++; this.ports.changed(); }

  update(owner: string, change: ProviderChange) {
    if (!this.owners.has(owner)) throw new RpcError('CANCELLED', 'Extensión fuera de la generación.');
    const owned = [...this.registrations.values()].filter(p => p.owner === owner);
    if (change?.op === 'dispose' || change?.op === 'refresh') {
      const provider = owned.find(p => p.id === change.id);
      if (!provider) return;
      this.registrations.delete(provider.key);
      this.cancelWhere(entry => entry.provider === provider);
      if (change.op === 'refresh') {
        const key = this.key++;
        this.registrations.set(key, { ...provider, key });
      }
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
    for (const [key, entry] of this.details) if (test(entry)) this.details.delete(key);
    for (const [key, entry] of this.actions) if (test(entry)) this.actions.delete(key);
    for (const [key, entry] of this.targets) if (test(entry)) this.targets.delete(key);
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

  private version(uri: string) { return uri === '' ? 0 : this.ports.version(uri); }

  private async filterLocations<T extends Link>(items: T[], entry: Active, version: number, current: () => boolean) {
    const allowed = new Set<string>();
    const paths = [...new Set(items.map(item => item.uri).filter(Boolean))].slice(0, 128);
    const { sender, provider, uri } = entry;
    // Bound concurrent stat calls for remote folders and recheck the
    // revision after every batch of potentially asynchronous policy checks.
    for (let offset = 0; offset < paths.length && current(); offset += 8) {
      await Promise.all(paths.slice(offset, offset + 8).map(async target => {
        if (target === uri && locationKinds.includes(provider.kind as LocationKind)) { allowed.add(target); return; }
        const web = provider.kind === 'links' && safeWebLink(target);
        if (!this.ports.authorise || (!web && !/^(?:\/|[a-zA-Z]:[\\/]|ssh:\/\/[^/]+\/)/.test(target))) return;
        try {
          const real = web ? target : await this.ports.authorise(provider.owner, target);
          if (!current() || !real) return;
          allowed.add(target);
          const key = JSON.stringify([sender, provider.key, uri, target]);
          if (this.targets.get(key)?.version === version) return;
          if (this.targets.size >= 4096) this.targets.delete(this.targets.keys().next().value!);
          this.targets.set(key, { ...entry, version, target });
        } catch { /* out of scope */ }
      }));
    }
    return items.filter(item => allowed.has(item.uri) ||
      (provider.kind === 'links' && item.handle !== undefined && !item.uri));
  }

  async reveal(sender: number, query: RevealQuery): Promise<string | null> {
    if (!query || typeof query.target !== 'string' || typeof query.uri !== 'string' ||
        !Number.isSafeInteger(query.key) || !this.ports.authorise) return null;
    const key = JSON.stringify([sender, query.key, query.uri, query.target]);
    const entry = this.targets.get(key);
    if (!entry || entry.version !== query.version || this.version(entry.uri) !== entry.version) return null;
    try {
      const web = entry.provider.kind === 'links' && safeWebLink(entry.target);
      if (web && !await this.ports.confirmWebLink?.(entry.provider.owner, entry.target)) return null;
      const real = web ? entry.target : await this.ports.authorise(entry.provider.owner, entry.target);
      if (this.targets.get(key) !== entry || this.version(entry.uri) !== entry.version) return null;
      return real || null;
    } catch { return null; }
  }

  async invoke(sender: number, query: ActionQuery) {
    const entry = this.actions.get(query?.handle);
    if (!entry || entry.sender !== sender || query.key !== entry.provider.key ||
        query.version !== entry.version || query.uri !== entry.uri || this.version(entry.uri) !== entry.version) return false;
    if (entry.provider.kind === 'rename') this.actions.delete(query.handle);
    try {
      return await this.ports.invoke?.(entry.provider.owner, entry.provider.id, query.handle) === true;
    } catch { return false; }
  }

  async provide(sender: number, query: ProviderQuery): Promise<ProviderOutput | null> {
    const provider = this.registrations.get(query?.key);
    if (!provider || this.pending.size >= 128 || !Number.isSafeInteger(query.requestId) ||
        !Number.isSafeInteger(query.version) || typeof query.uri !== 'string' ||
        !validInput(provider.kind, query.input)) return null;
    const { uri, version, input } = query;
    if (provider.kind === 'paste' && (!this.ports.canPaste?.(provider.owner) ||
        (input.paste?.phase === 'copy' ? !provider.paste?.prepare : !provider.paste?.provide))) return null;
    if ((provider.kind === 'workspaceSymbols') !== (uri === '')) return null;
    const scope = sender + '/' + provider.key + '/';
    if (input.resolve !== undefined) {
      const source = this.details.get(scope + input.resolve);
      if (!source || source.provider !== provider || source.sender !== sender ||
          source.uri !== uri || source.version !== version) return null;
    }
    const key = sender + '/' + query.requestId;
    if (this.pending.has(key) || this.version(uri) !== version) return null;
    const requestId = this.ticket++;
    const entry: Active = { requestId, uri, sender, provider };
    this.pending.set(key, entry);
    try {
      const output = await this.ports.request(provider.owner, { id: provider.id, requestId, uri, version, input });
      if (this.pending.get(key) !== entry || this.version(uri) !== version ||
          !validOutput(provider.kind, output, provider.legend) || JSON.stringify(output).length > 4 * 1024 * 1024) return null;
      if (provider.kind === 'paste' && !this.ports.canPaste?.(provider.owner)) return null;
      const current = () => this.pending.get(key) === entry && this.version(uri) === version;
      if (output && (output.kind === 'workspaceSymbols' || output.kind === 'callHierarchy' || output.kind === 'typeHierarchy')) {
        output.value = await this.filterLocations(output.value, entry, version, current);
        if (!current()) return null;
      }
      const details = output?.kind === 'completion' ? output.value.items :
        output?.kind === 'paste' || output?.kind === 'links' || output?.kind === 'inlays' || output?.kind === 'workspaceSymbols' ||
        output?.kind === 'callHierarchy' || output?.kind === 'typeHierarchy' ? output.value : [];
      if (details.length) {
        for (const item of details) {
          if (item.handle === undefined) continue;
          if (this.details.size >= 8192) this.details.delete(this.details.keys().next().value!);
          this.details.set(scope + item.handle, { ...entry, version });
        }
      }
      if (output && (output.kind === 'links' || locationKinds.includes(output.kind as LocationKind))) {
        const filtered = await this.filterLocations(output.value as Target[], entry, version, current);
        if (!current()) return null;
        return output.kind === 'links' ? { kind: output.kind, value: filtered }
          : { kind: output.kind as LocationKind, value: filtered };
      }
      if (output?.kind === 'rename' && output.value.phase !== 'reject' &&
          (input.newName === undefined) !== (output.value.phase === 'location')) return null;
      const actions = output?.kind === 'rename' && output.value.phase === 'edit' ? [output.value]
        : output?.kind === 'actions' || output?.kind === 'lenses' ? output.value : [];
      if (actions.length) {
        for (const item of actions) {
          if (this.actions.size >= 2048) this.actions.delete(this.actions.keys().next().value!);
          this.actions.set(item.handle, { ...entry, version });
        }
      }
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
