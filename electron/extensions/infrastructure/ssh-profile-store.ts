import { createHash } from 'node:crypto';
import { selection, type SshSelection } from '../domain/ssh-profile';
import { eligibleRemoteFolder } from '../domain/ssh-workspace';
import type { ProfileConfig } from '../../profile-config';

function key(workspace: string) {
  if (!eligibleRemoteFolder(workspace)) throw new Error('La carpeta SSH no es válida.');
  return createHash('sha256').update(workspace).digest('hex');
}

export class SshProfileStore {
  constructor(private readonly config: Pick<ProfileConfig, 'read' | 'write'>) {}

  get(workspace: string) {
    const item = this.config.read()[key(workspace)];
    try { return item ? selection(item) : undefined; }
    catch { return; }
  }

  set(workspace: string, selectionToSave?: SshSelection) {
    const data = this.config.read();
    const id = key(workspace);
    if (selectionToSave) {
      if (!data[id] && Object.keys(data).length >= 256)
        throw new Error('Se alcanzó el límite de 256 selecciones SSH en este perfil.');
      data[id] = selection(selectionToSave);
    } else delete data[id];
    this.config.write(data);
  }
}
