import { app, BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { ProfileConfig } from '../../profile-config';
import type { SshProfileAction } from '../domain/ssh-profile';
import { SshProfileStore } from '../infrastructure/ssh-profile-store';
import type { SshExecution } from '../infrastructure/hosts/ssh/execution';
import { confirmSsh } from './ssh-approval';

export function registerSshProfile(web: Electron.WebContents, execution: SshExecution, visible: (event: IpcMainInvokeEvent) => string | undefined,
  changed: () => void) {
  const store = new SshProfileStore(new ProfileConfig(() => path.join(app.getPath('userData'), 'extension-ssh-profiles.json')));
  web.ipc.handle('ext:ssh:profile', async (event, input: SshProfileAction) => {
    const workspace = input?.workspace;
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame ||
        !workspace || typeof workspace !== 'string' || visible(event) !== workspace)
      throw new Error('La selección SSH no corresponde a esta ventana.');
    const current = execution.profile(workspace);
    let cancelled = false;
    switch (input.action) {
      case 'get': break;
      case 'forget': store.set(workspace); break;
      case 'save': store.set(workspace, execution.validate(workspace, input.revision, input.selection)); break;
      case 'apply': {
        cancelled = !await execution.apply(workspace, input.revision, input.selection, async plan => {
          for (const [index, pkg] of plan.packages.entries()) {
            if (execution.profile(workspace).revision !== current.revision) throw new Error('Cambió la sesión SSH.');
            if (!await confirmSsh(event, workspace, () => visible(event), {
              ...pkg, review: { step: index + 1, total: plan.packages.length, settings: plan.settings },
            })) return false;
          }
          return true;
        });
        if (!cancelled) changed();
        break;
      }
      default: throw new Error('Acción de perfil SSH desconocida.');
    }
    if (visible(event) !== workspace) throw new Error('Cambió la carpeta SSH.');
    return { ...execution.profile(workspace), saved: store.get(workspace), cancelled };
  });
}
