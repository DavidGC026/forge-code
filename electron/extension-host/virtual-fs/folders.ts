import { inMount, mountAddress, type MountInfo, type MountNotice, type VirtualFileEvent } from '../../extensions/domain/virtual-files';
import type { FeaturePorts } from '../feature-ports';
import { asExtension } from '../owner';
import { resourceUri } from '../vscode-api/resource-uri';
import { VirtualProviders } from './provider';

type Listener = (state: MountNotice) => void;
type Folder = { uri: ReturnType<typeof resourceUri>; name: string; index: number };

/** A newly activated worker subscribes before loading user code. The main
 * process never needs to wake dormant extensions for a folder change. */
export class HostVirtualFiles {
  private readonly providers: VirtualProviders;
  private readonly snapshots = new Map<string, MountNotice>();
  private readonly listeners = new Map<string, Listener>();
  constructor(private readonly ports: FeaturePorts, private readonly enabled: boolean) {
    this.providers = new VirtualProviders(ports, enabled);
  }

  async listen(owner: string) {
    if (!this.enabled) return;
    const result = await this.ports.send(owner, 'mounts', { action: 'listen' }).catch(() => undefined);
    if (result) this.update(owner, result as MountNotice);
  }

  private update(owner: string, state: MountNotice) {
    if (!Number.isSafeInteger(state?.revision) || !Array.isArray(state.folders) ||
        state.revision <= (this.snapshots.get(owner)?.revision ?? -1)) return;
    this.snapshots.set(owner, { revision: state.revision, folders: state.folders });
    asExtension(owner, () => this.listeners.get(owner)?.(state));
  }

  accept(owner: string, event: VirtualFileEvent) {
    if (event?.action === 'folders') { this.update(owner, event.data); return true; }
    return this.providers.accept(owner, event);
  }

  workspace(owner: string) { return this.providers.workspace(owner); }
  folders(owner: string) { return this.snapshots.get(owner)?.folders ?? []; }
  writable(owner: string, scheme: string) {
    const roots = this.folders(owner).filter(item => item.uri.startsWith(scheme + ':'));
    return roots.length ? roots.some(root => root.writable) : this.providers.writable(owner, scheme);
  }
  bind(owner: string, fn: Listener) {
    this.listeners.set(owner, fn);
    const current = this.snapshots.get(owner);
    if (current) fn(current);
  }
  release(owner?: string) {
    this.providers.release(owner);
    if (owner) { this.snapshots.delete(owner); this.listeners.delete(owner); }
    else { this.snapshots.clear(); this.listeners.clear(); }
  }
}

/** Keep WorkspaceFolder object identity stable across file-only updates. */
export class VirtualFolders {
  private items = new Map<number, { root: string; folder: Folder }>();
  get list() { return Array.from(this.items.values(), item => item.folder); }

  change(roots: MountInfo[]) {
    const removed = [...this.items].filter(([id]) => !roots.some(root => root.key === id)).map(([, item]) => item.folder);
    const added: Folder[] = [];
    const items = new Map<number, { root: string; folder: Folder }>();
    for (const root of roots) {
      const index = items.size + 1;
      let item = this.items.get(root.key);
      if (!item) {
        item = { root: root.uri, folder: { uri: resourceUri(root.uri), name: root.name, index } };
        added.push(item.folder);
      } else item.folder.index = index;
      items.set(root.key, item);
    }
    this.items = items;
    return { removed, added };
  }

  find(value: string) {
    const address = mountAddress(value);
    if (!address) return;
    for (const { root, folder } of this.items.values()) {
      if (!inMount(root, address.uri)) continue;
      const relative = address.parts.slice(mountAddress(root)!.parts.length).join('/');
      return { folder, relative };
    }
  }
}
