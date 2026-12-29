import type { ExtensionHostDescriptor } from '../../../domain/rpc-protocol';
import type { InstalledExtensionRecord } from '../../../domain/extension-manifest';
import { placeExtension, type HostPlacement } from '../../../domain/host-placement';
import { allowedPreferences, selection, type SshSelection, type SshPlan, type SshProfile } from '../../../domain/ssh-profile';
import { RemotePermissions } from '../../../application/remote-permissions';
import { collectPackage } from './package';
import { sshHost } from './adapter';

type PackageInfo = { id: string; version: string; files: number; bytes: number };
type Options = {
  permissions: RemotePermissions;
  list?(): InstalledExtensionRecord[];
  settings?(): unknown;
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

  private check(workspace: string, revision: number) {
    const { permissions } = this.options;
    if (workspace !== this.options.workspace() || !permissions.status(workspace).trusted ||
        this.options.safeMode() || revision !== permissions.revision)
      throw new Error('Cambió la sesión SSH. Vuelve a abrir la selección.');
  }

  profile(workspace: string): SshProfile {
    const { permissions } = this.options;
    const revision = permissions.revision;
    this.check(workspace, revision);
    const records = (this.options.list?.() ?? []).filter(entry => this.placement(entry, 'trusted', false).ssh);
    const summary = ({ id, version }: InstalledExtensionRecord) => ({ id, version });
    return {
      revision, workspace, choices: records.map(summary),
      current: {
        packages: records.filter(entry => permissions.allowed(workspace, entry)).map(summary),
        settings: permissions.preferences(workspace) ?? allowedPreferences(this.options.settings?.()),
      },
    };
  }

  validate(workspace: string, revision: number, raw: SshSelection) {
    this.check(workspace, revision);
    const proposal = selection(raw);
    for (const { id, version } of proposal.packages) this.resolve(workspace, id, version);
    return proposal;
  }

  /** Build a complete plan locally. No permission changes while a disk read
   * or the native confirmation is pending. Verifying the package again in
   * host() binds the first transfer to exactly the bytes that were reviewed. */
  async apply(workspace: string, revision: number, raw: SshSelection, confirm: (plan: SshPlan) => Promise<boolean>) {
    const proposal = this.validate(workspace, revision, raw);
    const approvals: { entry: InstalledExtensionRecord; digest: string }[] = [];
    const plan: SshPlan = { settings: proposal.settings, packages: [] };
    for (const { id, version } of proposal.packages) {
      this.check(workspace, revision);
      const entry = this.resolve(workspace, id, version);
      const descriptor = { ...this.options.descriptor(entry), target: 'ssh' as const };
      const transfer = await collectPackage(this.options.packageRoot(), descriptor);
      plan.packages.push({ id, version, files: transfer.files.length, bytes: transfer.size });
      transfer.files.length = 0;
      approvals.push({ entry: { ...entry }, digest: transfer.digest });
    }
    this.check(workspace, revision);
    if (approvals.length && !await confirm(plan)) return false;
    this.check(workspace, revision);
    for (const { entry } of approvals) {
      const latest = this.resolve(workspace, entry.id, entry.version);
      if (entry.dir !== latest.dir || entry.main !== latest.main || entry.sha256 !== latest.sha256)
        throw new Error('La instalación cambió. Revisa la selección de extensiones SSH.');
    }
    this.options.permissions.replace(workspace, revision, approvals, proposal.settings);
    await this.options.refresh('selección del perfil SSH');
    return true;
  }

  host(descriptor: ExtensionHostDescriptor) {
    const { permissions } = this.options;
    const workspace = this.options.workspace() || '';
    const entry = this.resolve(workspace, descriptor.id, descriptor.version);
    const digest = permissions.digest(workspace, entry);
    if (!digest || descriptor.main !== entry.main || descriptor.dir !== entry.dir)
      throw new Error('El paquete requiere permiso para ejecutarse en la carpeta SSH.');
    const preferences = permissions.preferences(workspace);
    const authorized = () => this.options.workspace() === workspace && permissions.digest(workspace, entry) === digest &&
      JSON.stringify(permissions.preferences(workspace)) === JSON.stringify(preferences);
    return sshHost({ descriptor, digest, workspace, authorized, preferences,
      packageRoot: this.options.packageRoot(), storageRoot: this.options.storageRoot() });
  }
}
