import { parseActivationEvent } from '../../domain/activation-events';
import type { InstalledExtensionRecord } from '../../domain/extension-manifest';
import { contentScheme } from '../../domain/virtual-documents';
import { inMount, mountAddress, mountLimits, type MountCandidate, type MountChange, type MountInfo,
  type MountNotice, type MountSnapshot, type VirtualFileUpdate } from '../../domain/virtual-files';
import { ProviderIO, fail, type Provider, type Target, type Transport } from './provider-io';

type Ports = {
  trusted(): boolean;
  occupied(scheme: string): boolean;
  send: Transport;
  activate(owner: string, event: string): Promise<unknown>;
  changed(): void;
};
type Entry = Pick<InstalledExtensionRecord, 'id' | 'capabilities' | 'activationEvents'>;
type Mounted = { provider: Provider; info: MountInfo; stamp: number };
export type Scope = Target & { root?: Mounted };

export class MountRegistry {
  private revision = 0;
  private generation = 0;
  private next = 1;
  private readonly owners = new Set<string>();
  private readonly listeners = new Set<string>();
  private readonly providers = new Map<string, Provider>();
  private readonly roots = new Map<number, Mounted>();
  private readonly queue = new Map<string, MountChange>();
  private timer?: ReturnType<typeof setTimeout>;
  private declared: MountCandidate[] = [];
  readonly io: ProviderIO;

  constructor(private readonly ports: Ports) { this.io = new ProviderIO(ports.send); }

  begin(records: Entry[]) {
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.queue.clear();
    this.declared = [];
    this.listeners.clear();
    this.owners.clear();
    this.roots.clear();
    this.providers.clear();
    for (const entry of records) {
      if (entry.capabilities.virtualWorkspaces.supported === 'unsupported') continue;
      this.owners.add(entry.id);
      for (const raw of entry.activationEvents) {
        const event = parseActivationEvent(raw);
        if (event.kind !== 'fileSystem' || !contentScheme(event.scheme) || this.declared.length >= mountLimits.providers) continue;
        if (!this.declared.some(item => item.scheme === event.scheme && item.owner === entry.id))
          this.declared.push({ scheme: event.scheme, owner: entry.id });
      }
    }
    this.changed();
  }

  release(owner: string) {
    this.listeners.delete(owner);
    this.owners.delete(owner);
    this.declared = this.declared.filter(item => item.owner !== owner);
    for (const provider of this.providers.values()) if (provider.owner === owner) this.drop(provider);
    this.changed();
  }

  private drop(provider: Provider) {
    this.providers.delete(provider.scheme);
    for (const [id, root] of this.roots) if (root.provider === provider) this.roots.delete(id);
  }

  has(scheme: string) { return this.providers.has(scheme); }
  root(uri: string) {
    if (this.ports.trusted()) for (const root of this.roots.values()) if (inMount(root.info.uri, uri)) return root;
  }

  private notice(): MountNotice {
    return { revision: this.revision, folders: Array.from(this.roots.values(), root => root.info) };
  }
  snapshot(): MountSnapshot {
    const revision = this.revision;
    if (!this.ports.trusted()) return { revision, folders: [], available: [] };
    const available: MountCandidate[] = [...this.providers.values()].map(({ owner, scheme, readonly }) => ({ owner, scheme, readonly }));
    for (const item of this.declared) if (!this.has(item.scheme) && !this.ports.occupied(item.scheme)) available.push(item);
    const folders = Array.from(this.roots.values(), root => ({ ...root.info, stamp: root.stamp }));
    return { revision, available, folders };
  }

  changed(folders = true) {
    this.revision++;
    this.ports.changed();
    if (!folders) return;
    if (!this.listeners.size || !this.ports.trusted()) { this.queue.clear(); return; }
    const data = this.notice();
    if (this.queue.size) data.changes = [...this.queue.values()].filter(item => this.root(item.uri));
    this.queue.clear();
    for (const owner of this.listeners) {
      void this.ports.send(owner, { action: 'folders', data }).catch(() => {});
    }
  }

  notify(provider: Provider, changes: MountChange[]) {
    for (const value of changes.slice(0, mountLimits.events)) {
      if (![1, 2, 3].includes(value?.type)) continue;
      const address = mountAddress(value.uri);
      const root = address && this.root(address.uri);
      if (!address || !root || root.provider !== provider) continue;
      root.stamp++;
      if (this.queue.size < mountLimits.events || this.queue.has(address.uri))
        this.queue.set(address.uri, { type: value.type, uri: address.uri });
    }
    if (this.queue.size && !this.timer) this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.queue.size) this.changed();
    }, 24);
  }

  update(owner: string, data: VirtualFileUpdate) {
    if (!this.owners.has(owner) || !this.ports.trusted()) return false;
    if (data?.action === 'listen') { this.listeners.add(owner); return this.notice(); }
    if (!Number.isSafeInteger(data?.id) || data.id < 1) return false;
    const entry = [...this.providers.values()].find(item => item.owner === owner && item.id === data.id);
    if (data.action === 'register') {
      const { scheme } = data;
      if (entry || !contentScheme(scheme) || this.has(scheme) || this.ports.occupied(scheme) ||
          this.providers.size >= mountLimits.providers) return false;
      this.providers.set(scheme, { owner, scheme, id: data.id,
        sensitive: data.caseSensitive === true, readonly: data.readonly !== false });
      this.changed(false);
      return true;
    }
    if (!entry) return false;
    if (data.action === 'dispose') { this.drop(entry); this.changed(); return true; }
    if (data.action !== 'change' || !Array.isArray(data.changes)) return false;
    this.notify(entry, data.changes);
    return true;
  }

  async mount(owner: string, raw: string, writable: boolean) {
    const address = mountAddress(raw);
    const generation = this.generation;
    if (!address || !this.snapshot().available.some(item => item.owner === owner && item.scheme === address.scheme))
      throw new Error('Elige un proveedor y una dirección de carpeta válidos.');
    const { scheme, uri, parts, authority } = address;
    if (!this.has(scheme)) await this.ports.activate(owner, 'onFileSystem:' + scheme);
    const provider = this.providers.get(scheme);
    const live = () => this.generation === generation && this.ports.trusted() && this.providers.get(scheme) === provider;
    if (!provider || !live() || provider.owner !== owner) return fail('Unavailable');
    if (provider.readonly && writable) throw new Error('El proveedor solo permite lectura.');
    const check = () => {
      if (!live() || this.roots.size >= mountLimits.roots) return fail('Unavailable');
      for (const root of this.roots.values()) {
        if (root.provider !== provider) continue;
        const other = mountAddress(root.info.uri)!;
        const fold = (s: string) => provider.sensitive ? s : s.toLowerCase();
        if (fold(other.authority) === fold(authority) &&
            other.parts.slice(0, parts.length).every((part, i) => fold(part) === fold(parts[i])))
          throw new Error('Esta carpeta ya está abierta o se solapa con otra.');
      }
    };
    check();
    const target = { uri, provider, live, writable: writable === true };
    const stat = await this.io.stat(target);
    if (stat.type !== 2) return fail('FileNotADirectory');
    if (stat.permissions === 1 && writable) return fail();
    await this.io.list(target);
    check();
    const info: MountInfo = { key: this.next++, owner, uri, writable: target.writable,
      name: parts.at(-1) || authority || scheme };
    try {
      await this.io.request(target, { action: 'watch', id: provider.id, key: info.key, uri });
      check();
    } catch (error) {
      if (live()) this.unwatch({ info, provider, stamp: 0 });
      throw error;
    }
    this.roots.set(info.key, { info, provider, stamp: 0 });
    this.changed();
    return info;
  }

  private unwatch({ provider, info }: Mounted) {
    void this.ports.send(provider.owner, { action: 'unwatch', id: provider.id, key: info.key, uri: info.uri }).catch(() => {});
  }
  unmount(key: number) {
    const root = this.roots.get(key);
    if (!root) return false;
    this.roots.delete(key);
    this.unwatch(root);
    this.changed();
    return true;
  }

  resolve(raw: unknown, actor: string | number): Scope {
    const address = mountAddress(raw);
    if (!address || !this.ports.trusted()) return fail();
    const { uri, scheme } = address;
    const provider = this.providers.get(scheme);
    const root = this.root(uri);
    if (!provider) return fail('Unavailable');
    const privateAccess = () => actor === provider.owner && ![...this.roots.values()].some(item => item.provider === provider);
    const allowed = () => typeof actor === 'number' ? root?.info.key === actor :
      this.owners.has(actor) && (!!root || privateAccess());
    const live = () => this.ports.trusted() && this.providers.get(scheme) === provider &&
      (!root || this.roots.get(root.info.key) === root) && allowed();
    if (!live()) return fail();
    return { provider, root, uri, live, writable: root?.info.writable ?? !provider.readonly };
  }
}
