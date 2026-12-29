import { contentScheme } from '../../extensions/domain/virtual-documents';
import { mountAddress, mountLimits, namedEntries, isVirtualBytes, fileStat, type FileReply, type ProviderCall,
  type VirtualFileEvent, type VirtualFileUpdate, type MountChange } from '../../extensions/domain/virtual-files';
import { Disposable, Uri, type Event } from '../vscode-api/primitives';
import { resourcePath, resourceUri } from '../vscode-api/resource-uri';
import { asExtension } from '../owner';
import { toBase64, fromBase64 } from '../bytes';
import type { FeaturePorts } from '../feature-ports';

type Subscription = { dispose(): unknown };
type Result<T> = T | PromiseLike<T>;
type Provider = {
  onDidChangeFile: Event<readonly { type: number; uri: Uri }[]>;
  watch(uri: Uri, opts: { recursive: boolean; excludes: string[] }): Subscription;
  stat(uri: Uri): Result<unknown>;
  readDirectory(uri: Uri): Result<[string, number][]>;
  readFile(uri: Uri): Result<Uint8Array>;
  writeFile?(uri: Uri, bytes: Uint8Array, options: { create: boolean; overwrite: boolean }): Result<void>;
  createDirectory?(uri: Uri): Result<void>;
  delete?(uri: Uri, options: { recursive: boolean }): Result<void>;
  rename?(uri: Uri, target: Uri, options: { overwrite: boolean }): Result<void>;
  copy?(uri: Uri, target: Uri, options: { overwrite: boolean }): Result<void>;
};
type Registration = {
  owner: string; scheme: string; provider: Provider; readonly: boolean; sensitive: boolean;
  events?: Subscription; watches: Map<number, Subscription>;
};
type Options = { isReadonly?: unknown; isCaseSensitive?: boolean };
type Dispatch = Exclude<VirtualFileEvent, { action: 'folders' }>;
const denied: FileReply = { ok: false, code: 'NoPermissions' };
const unavailable: FileReply = { ok: false, code: 'Unavailable' };

async function invoke(entry: Registration, call: ProviderCall): Promise<FileReply> {
  const { provider, scheme } = entry;
  if (!call || mountAddress(call.uri)?.scheme !== scheme) return denied;
  const uri = resourceUri(call.uri);
  switch (call.operation) {
    case 'stat': {
      const data = fileStat(await provider.stat(uri), entry.readonly);
      return data ? { ok: true, data } : unavailable;
    }
    case 'readDirectory': {
      const data = namedEntries(await provider.readDirectory(uri), entry.sensitive);
      return data ? { ok: true, data } : unavailable;
    }
    case 'readFile': {
      const bytes = await provider.readFile(uri);
      return bytes instanceof Uint8Array && bytes.length <= mountLimits.size ? { ok: true, data: toBase64(bytes) } : unavailable;
    }
  }
  if (entry.readonly) return denied;
  switch (call.operation) {
    case 'writeFile':
      if (!provider.writeFile || !isVirtualBytes(call.content)) return denied;
      await provider.writeFile(uri, fromBase64(call.content), { create: call.create === true, overwrite: call.overwrite === true });
      break;
    case 'createDirectory':
      if (!provider.createDirectory) return denied;
      await provider.createDirectory(uri);
      break;
    case 'delete':
      if (!provider.delete) return denied;
      await provider.delete(uri, { recursive: call.recursive === true });
      break;
    case 'rename': case 'copy': {
      const fn = provider[call.operation];
      if (!fn || !call.target || mountAddress(call.target)?.scheme !== scheme) return denied;
      await fn.call(provider, uri, resourceUri(call.target), { overwrite: call.overwrite === true });
      break;
    }
    default: return denied;
  }
  return { ok: true };
}

function close(item?: Subscription) {
  try { item?.dispose(); } catch { /* Release all remaining watchers. */ }
}

export class VirtualProviders {
  private next = 1;
  private entries = new Map<number, Registration>();
  constructor(private ports: FeaturePorts, private enabled: boolean) {}

  private send(owner: string, event: VirtualFileUpdate) {
    void this.ports.send(owner, 'mounts', event).catch(() => false).then(accepted => {
      if (event.action === 'register' && accepted !== true && this.entries.has(event.id)) {
        this.drop(event.id, false);
        this.ports.warn(owner, 'No se pudo registrar el sistema de archivos ' + event.scheme + '.');
      }
    });
  }

  workspace(owner: string) {
    return { registerFileSystemProvider: (raw: string, provider: Provider, options?: Options) => {
      const scheme = typeof raw === 'string' && raw.toLowerCase();
      if (!this.enabled || !contentScheme(scheme) || typeof provider?.stat !== 'function' ||
          typeof provider.readFile !== 'function' || typeof provider.readDirectory !== 'function' ||
          typeof provider.watch !== 'function' || typeof provider.onDidChangeFile !== 'function' ||
          this.entries.size >= mountLimits.providers || [...this.entries.values()].some(item => item.scheme === scheme))
        throw new Error('Esquema ocupado, proveedor inválido o carpeta sin confianza.');
      const id = this.next++;
      const entry: Registration = { owner, scheme, provider, readonly: !!options?.isReadonly || !provider.writeFile,
        sensitive: options?.isCaseSensitive === true, watches: new Map() };
      entry.events = provider.onDidChangeFile(values => {
        if (this.entries.get(id) !== entry || !Array.isArray(values)) return;
        const changes: MountChange[] = [];
        for (const value of values.slice(0, mountLimits.events)) {
          if (!(value?.uri instanceof Uri) || ![1, 2, 3].includes(value.type)) continue;
          try {
            const address = mountAddress(resourcePath(value.uri));
            if (address?.scheme === scheme) changes.push({ uri: address.uri, type: value.type });
          } catch { /* Invalid resource from the provider. */ }
        }
        if (changes.length) this.send(owner, { action: 'change', id, changes });
      });
      this.entries.set(id, entry);
      this.send(owner, { action: 'register', id, scheme, readonly: entry.readonly, caseSensitive: entry.sensitive });
      return new Disposable(() => this.drop(id, true));
    } };
  }

  async accept(owner: string, event: Dispatch): Promise<FileReply> {
    const entry = this.entries.get(event?.id);
    if (!entry || entry.owner !== owner) return denied;
    try {
      const response = await asExtension(owner, async (): Promise<FileReply> => {
        if (event.action === 'operate') return invoke(entry, event.call);
        if (mountAddress(event.uri)?.scheme !== entry.scheme || !Number.isSafeInteger(event.key)) return denied;
        if (event.action === 'watch') {
          if (entry.watches.has(event.key) || entry.watches.size >= mountLimits.roots) return denied;
          const watcher = entry.provider.watch(resourceUri(event.uri), { recursive: true, excludes: [] });
          if (!watcher || typeof watcher.dispose !== 'function') return unavailable;
          if (this.entries.get(event.id) !== entry) { close(watcher); return unavailable; }
          entry.watches.set(event.key, watcher);
        } else if (event.action === 'unwatch') {
          const watcher = entry.watches.get(event.key);
          entry.watches.delete(event.key);
          close(watcher);
        } else return denied;
        return { ok: true };
      });
      return this.entries.get(event.id) === entry ? response : unavailable;
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      return { ok: false, code: typeof code === 'string' ? code.slice(0, 48) : 'Unavailable' };
    }
  }

  writable(owner: string, scheme: string) {
    const entry = [...this.entries.values()].find(item => item.owner === owner && item.scheme === scheme);
    return entry ? !entry.readonly : undefined;
  }
  private drop(id: number, notify: boolean) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    close(entry.events);
    for (const watcher of entry.watches.values()) close(watcher);
    if (notify) this.send(entry.owner, { action: 'dispose', id });
  }
  release(owner?: string) {
    for (const [id, entry] of this.entries) if (!owner || entry.owner === owner) this.drop(id, true);
  }
}
