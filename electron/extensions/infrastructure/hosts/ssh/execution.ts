import type { ExtensionHostDescriptor } from '../../../domain/rpc-protocol';
import type { InstalledExtensionRecord } from '../../../domain/extension-manifest';
import { placeExtension, type HostPlacement } from '../../../domain/host-placement';
import { RemotePermissions } from '../../../application/remote-permissions';
import { collectPackage } from './package';
import { sshHost } from './adapter';

type PackageInfo = { id: string; version: string; files: number; bytes: number };
type Options = {
  permissions: RemotePermissions;
  storageRoot(): string; packageRoot(): string; workspace(): string | null; safeMode(): boolean;
  get(id: string): InstalledExtensionRecord | undefined | null;
  descriptor(entry: InstalledExtensionRecord): ExtensionHostDescriptor;
  refresh(reason: string): Promise<void>;
};

/** Resolve the same record and workspace before reading, after prompting
 * and when the first activation actually asks for a process. */
export class SshExecution {
  constructor(private options: Options) {}

  placement(entry: InstalledExtensionRecord, trust: 'trusted' | 'restricted', safeMode: boolean): HostPlacement {
    const workspace = this.options.workspace();
    const remote = this.options.permissions.allowed(workspace, entry);
    const input = { workspace, safeMode, worker: true, trust, remote };
    const selected = placeExtension(entry, input);
    if (!workspace || selected.workspace !== 'ssh' || trust !== 'trusted' ||
        placeExtension(entry, { ...input, remote: true }).target !== 'ssh') return selected;
    return { ...selected, ssh: { workspace, authorized: remote } };
  }

  private resolve(workspace: string, id: string, version: string) {
    const { permissions } = this.options;
    const entry = this.options.get(id);
    if (!entry || entry.id !== id || entry.version !== version || this.options.workspace() !== workspace ||
        !permissions.status(workspace).trusted || this.options.safeMode() ||
        !this.placement(entry, 'trusted', false).ssh)
      throw new Error('La extensión o la carpeta SSH ya no están disponibles.');
    return entry;
  }

  async change(workspace: string, id: string, version: string, allowed: boolean,
    confirm: (info: PackageInfo) => Promise<boolean>) {
    const entry = this.resolve(workspace, id, version);
    const { permissions } = this.options;
    if (permissions.allowed(workspace, entry) === allowed) return true;
    if (!allowed) permissions.forget(id);
    else {
      const revision = permissions.revision;
      const descriptor = { ...this.options.descriptor(entry), target: 'ssh' as const };
      const transfer = await collectPackage(this.options.packageRoot(), descriptor);
      const files = transfer.files.length;
      transfer.files.length = 0;
      if (revision !== permissions.revision) throw new Error('Cambió la sesión SSH.');
      if (!await confirm({ id, version, files, bytes: transfer.size })) return false;
      const latest = this.resolve(workspace, id, version);
      if (revision !== permissions.revision || entry.dir !== latest.dir || entry.main !== latest.main ||
          entry.sha256 !== latest.sha256) throw new Error('La instalación cambió. Revisa la versión antes de autorizarla.');
      permissions.authorize(workspace, entry, transfer.digest);
    }
    await this.options.refresh('cambio de permisos de ejecución SSH');
    return true;
  }

  host(descriptor: ExtensionHostDescriptor) {
    const { permissions } = this.options;
    const workspace = this.options.workspace() || '';
    const entry = this.resolve(workspace, descriptor.id, descriptor.version);
    const digest = permissions.digest(workspace, entry);
    if (!digest || descriptor.main !== entry.main || descriptor.dir !== entry.dir)
      throw new Error('El paquete requiere permiso para ejecutarse en la carpeta SSH.');
    const authorized = () => this.options.workspace() === workspace && permissions.digest(workspace, entry) === digest;
    return sshHost({ descriptor, digest, workspace, authorized,
      packageRoot: this.options.packageRoot(), storageRoot: this.options.storageRoot() });
  }
}
