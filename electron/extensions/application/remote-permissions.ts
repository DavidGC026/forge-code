import type { InstalledExtensionRecord } from '../domain/extension-manifest';
import { allowedPreferences, type SshPreferences } from '../domain/ssh-profile';
import { eligibleRemoteFolder } from '../domain/ssh-workspace';

type RecordKey = Pick<InstalledExtensionRecord, 'id' | 'version' | 'dir' | 'sha256' | 'enabled' | 'main'>;
type Permission = Pick<RecordKey, 'version' | 'dir' | 'sha256' | 'main'> & { digest: string };

/** A connection never borrows trust from another folder, another window
 * or an earlier process. Approving a workspace does not copy any code. */
export class RemotePermissions {
  private changes = 0;
  private settings?: SshPreferences;

  preferences(workspace: string) {
    if (this.status(workspace).trusted && this.settings) return { ...this.settings };
  }
  get revision() { return this.changes; }
  private decision?: { workspace: string; trusted: boolean };
  private approvals = new Map<string, Permission>();

  status(workspace: string) {
    const decided = this.decision?.workspace === workspace;
    return {
      canGrant: eligibleRemoteFolder(workspace), decided,
      trusted: decided && this.decision!.trusted,
    };
  }

  decide(workspace: string, trusted: boolean) {
    if (!eligibleRemoteFolder(workspace)) throw new Error('La carpeta SSH no tiene una dirección válida.');
    if (!trusted || this.decision?.workspace !== workspace) this.clear();
    this.decision = { workspace, trusted };
  }

  clear() {
    this.changes++;
    this.decision = undefined;
    this.settings = undefined;
    this.approvals.clear();
  }

  forget(id: string) { this.changes++; this.approvals.delete(id); }

  digest(workspace: string, extension: RecordKey) {
    return this.allowed(workspace, extension) ? this.approvals.get(extension.id)?.digest : undefined;
  }

  authorize(workspace: string, extension: RecordKey, digest: string) {
    this.approvals.set(extension.id, this.permission(workspace, extension, digest));
    this.changes++;
  }

  replace(workspace: string, revision: number, entries: { entry: RecordKey; digest: string }[], settings: SshPreferences) {
    if (this.changes !== revision || !this.status(workspace).trusted) throw new Error('Cambió la sesión SSH.');
    const next = new Map<string, Permission>();
    for (const { entry, digest } of entries) next.set(entry.id, this.permission(workspace, entry, digest));
    this.approvals = next;
    this.settings = allowedPreferences(settings);
    this.changes++;
  }

  private permission(workspace: string, extension: RecordKey, digest: string): Permission {
    if (!this.status(workspace).trusted || !extension.enabled || !extension.main)
      throw new Error('Se necesita una carpeta SSH de confianza y una extensión habilitada para Node.');
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Falta verificar el contenido de la extensión SSH.');
    const { version, dir, sha256, main } = extension;
    return { version, dir, sha256, main, digest };
  }

  allowed(workspace: string | null, extension: RecordKey) {
    const approval = this.approvals.get(extension.id);
    return !!approval && !!workspace && this.status(workspace).trusted && extension.enabled &&
      extension.version === approval.version && extension.dir === approval.dir &&
      extension.main === approval.main && extension.sha256 === approval.sha256;
  }
}
