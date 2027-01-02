import { contentScheme, virtualLimits, virtualName, virtualScheme,
  type VirtualPresentation, type VirtualEvent, type VirtualUpdate } from '../domain/virtual-documents';
import { RpcError } from '../domain/rpc-protocol';
import type { MirroredDocument } from './document-mirror';

export type Placement = { preserveFocus: boolean; viewColumn?: number };
type Ports = {
  trusted(): boolean;
  send(owner: string, event: VirtualEvent): Promise<unknown>;
  present(uri: string, virtual: VirtualPresentation, placement: Placement): Promise<boolean>;
  adopted(owner: string, uri: string, document?: MirroredDocument): void;
};
type Provider = { owner: string; id: number; scheme: string };
type Entry = {
  key: number; uri: string; readers: Set<string>; provider?: Provider; ticket?: number;
  document?: MirroredDocument; shown: boolean; pending?: Promise<void>; changed?: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
const unavailable = () => new RpcError('HOST_UNAVAILABLE', 'No hay proveedor de texto disponible para este documento.');

/** Read-only text is never resolved against a filesystem. Hidden documents
 * go only to their readers. Once visible, the regular editor mirror owns
 * the text revision used by language providers. */
export class VirtualDocuments {
  private owners = new Set<string>();
  private entries = new Map<string, Entry>();
  private providers = new Set<Provider>();
  private next = 1;
  constructor(private ports: Ports) {}

  begin(owners: string[]) {
    for (const entry of this.entries.values()) this.drop(entry, true);
    this.owners = new Set(owners);
    this.providers.clear();
  }

  release(owner: string) {
    this.owners.delete(owner);
    for (const provider of this.providers) if (provider.owner === owner) this.unregister(provider);
    for (const entry of this.entries.values()) {
      entry.readers.delete(owner);
      if (!entry.shown && !entry.readers.size) this.drop(entry, false);
    }
  }

  private unregister(provider: Provider) {
    this.providers.delete(provider);
    for (const entry of this.entries.values()) if (entry.provider === provider) this.drop(entry, true);
  }

  has(scheme: string) { return [...this.providers].some(provider => provider.scheme === scheme); }

  update(owner: string, data: VirtualUpdate) {
    if (!this.owners.has(owner) || !Number.isSafeInteger(data?.id) || data.id < 1) return false;
    const provider = [...this.providers].find(item => item.owner === owner && item.id === data.id);
    if (data.action === 'register') {
      if (!this.ports.trusted() || provider || !contentScheme(data.scheme) || this.providers.size >= virtualLimits.providers)
        return false;
      this.providers.add({ owner, id: data.id, scheme: data.scheme });
      return true;
    }
    if (!provider) return false;
    if (data.action === 'dispose') { this.unregister(provider); return true; }
    if (data.action !== 'change' || virtualScheme(data.uri) !== provider.scheme || !this.ports.trusted()) return false;
    const entry = this.entries.get(data.uri);
    if (entry?.provider !== provider) return false;
    this.schedule(entry);
    return true;
  }

  private live(entry: Entry) {
    return this.entries.get(entry.uri) === entry && this.ports.trusted();
  }

  private schedule(entry: Entry) {
    if (entry.pending) { entry.changed = true; return; }
    if (entry.timer) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (!this.live(entry) || !entry.provider) return;
      // A transient error leaves the last successful version on screen.
      this.start(entry, [entry.provider]).catch(() => {});
    }, 32);
  }

  private start(entry: Entry, providers: Provider[]) {
    const pending = this.provide(entry, providers).finally(() => {
      entry.pending = undefined;
      if (entry.changed && this.live(entry)) {
        entry.changed = false;
        this.schedule(entry);
      }
    });
    entry.pending = pending;
    return pending;
  }

  private async provide(entry: Entry, providers: Provider[]) {
    const { uri } = entry;
    for (const provider of providers) {
      if (!this.live(entry)) throw unavailable();
      if (!this.providers.has(provider)) continue;
      entry.provider = provider;
      const ticket = entry.ticket = this.next++;
      let content: unknown;
      try {
        content = await this.ports.send(provider.owner, { action: 'provide', id: provider.id, ticket, uri });
      } catch {
        if (this.live(entry)) this.cancel(entry);
        continue;
      } finally { entry.ticket = undefined; }
      if (!this.live(entry) || !this.providers.has(provider)) throw unavailable();
      if (typeof content !== 'string' || content.length > virtualLimits.characters) continue;
      const previous = entry.document;
      if (previous?.content === content) return;
      let size = content.length;
      for (const item of this.entries.values()) if (entry !== item) size += item.document?.content.length ?? 0;
      if (size > virtualLimits.total) throw new RpcError('INVALID_PAYLOAD', 'Cierra otros documentos virtuales para liberar espacio.');
      entry.document = { uri, content, isDirty: false, version: (previous?.version ?? 0) + 1, languageId: 'plaintext' };
      if (previous && entry.shown) await this.present(entry, 'change');
      else if (previous) for (const reader of entry.readers) this.ports.adopted(reader, uri, entry.document);
      return;
    }
    throw unavailable();
  }

  private async load(owner: string, uri: string) {
    const scheme = virtualScheme(uri);
    if (!scheme || !this.owners.has(owner) || !this.ports.trusted()) throw unavailable();
    let entry = this.entries.get(uri);
    if (!entry) {
      if (this.entries.size >= virtualLimits.documents) {
        const idle = [...this.entries.values()].find(item => !item.shown && !item.pending);
        if (!idle) throw new RpcError('INVALID_PAYLOAD', 'Demasiados documentos virtuales abiertos.');
        this.drop(idle, true);
      }
      entry = { key: this.next++, uri, readers: new Set(), shown: false };
      this.entries.set(uri, entry);
      this.start(entry, [...this.providers].filter(item => item.scheme === scheme));
    }
    entry.readers.add(owner);
    try {
      if (!entry.document) await entry.pending;
    } catch (error) {
      if (!entry.document) this.drop(entry, false);
      throw error;
    }
    if (!this.live(entry) || !entry.readers.has(owner) || !entry.document) throw unavailable();
    return entry;
  }

  async read(owner: string, uri: string) {
    return (await this.load(owner, uri)).document!;
  }

  async show(owner: string, uri: string, placement: Placement) {
    const entry = await this.load(owner, uri);
    entry.shown = true;
    const shown = await this.present(entry, 'open', placement);
    if (!shown) this.drop(entry, true);
    return shown && this.live(entry);
  }

  private present(entry: Entry, action: 'open' | 'change' | 'close',
    placement: Placement = { preserveFocus: true }) {
    const { key, uri, document, provider } = entry;
    if (!document || !provider) return Promise.resolve(false);
    const info = { owner: provider.owner, key, revision: document.version };
    return this.ports.present(uri, action === 'close' ? { action, ...info } :
      { action, ...info, name: virtualName(uri), content: document.content }, placement);
  }

  visible(uri: string) { return this.entries.get(uri)?.shown === true; }

  closed(uri: string) {
    const entry = this.entries.get(uri);
    if (entry?.shown) this.drop(entry, false);
  }

  private cancel(entry: Entry) {
    if (!entry.ticket || !entry.provider) return;
    const { id, owner } = entry.provider;
    void this.ports.send(owner, { action: 'cancel', id, ticket: entry.ticket }).catch(() => {});
    entry.ticket = undefined;
  }

  private drop(entry: Entry, notify: boolean) {
    if (this.entries.get(entry.uri) !== entry) return;
    this.entries.delete(entry.uri);
    if (entry.timer) clearTimeout(entry.timer);
    this.cancel(entry);
    if (!notify || !entry.document) return;
    if (entry.shown) void this.present(entry, 'close').catch(() => {});
    else for (const reader of entry.readers) this.ports.adopted(reader, entry.uri);
  }
}
