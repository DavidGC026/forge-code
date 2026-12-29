import type { InstalledExtensionRecord } from '../domain/extension-manifest';
import { eligibleRemoteFolder } from '../domain/ssh-workspace';

type RecordKey = Pick<InstalledExtensionRecord, 'id' | 'version' | 'dir' | 'sha256' | 'enabled' | 'main'>;
type Permission = Pick<RecordKey, 'version' | 'dir' | 'sha256' | 'main'>;

/** A connection never borrows trust from another folder, another window
 * or an earlier process. Approving a workspace does not copy any code. */
export class RemotePermissions {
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
    this.decision = undefined;
    this.approvals.clear();
  }

  forget(id: string) { this.approvals.delete(id); }

  authorize(workspace: string, extension: RecordKey) {
    if (!this.status(workspace).trusted || !extension.enabled || !extension.main)
      throw new Error('Se necesita una carpeta SSH de confianza y una extensión habilitada para Node.');
    const { version, dir, sha256, main } = extension;
    this.approvals.set(extension.id, { version, dir, sha256, main });
  }

  allowed(workspace: string | null, extension: RecordKey) {
    const approval = this.approvals.get(extension.id);
    return !!approval && !!workspace && this.status(workspace).trusted && extension.enabled &&
      extension.version === approval.version && extension.dir === approval.dir &&
      extension.main === approval.main && extension.sha256 === approval.sha256;
  }
}
