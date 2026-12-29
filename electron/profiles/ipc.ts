import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { launchProfile } from './launch';
import type { ProfileCatalog } from './catalog';
import type { Profile, ProfileSnapshot } from './protocol';

export function registerProfiles(catalog: ProfileCatalog, current: Profile) {
  const validate = ({ sender, senderFrame }: IpcMainInvokeEvent) => {
    if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame)
      throw new Error('Se requiere una ventana de Forge.');
  };
  const snapshot = (): ProfileSnapshot => ({ current, profiles: catalog.list() });
  ipcMain.handle('profiles:list', event => {
    validate(event);
    return snapshot();
  });
  ipcMain.handle('profiles:create', (event, name: string) => {
    validate(event);
    const created = catalog.create(name);
    return { ...snapshot(), created };
  });
  ipcMain.handle('profiles:open', async (event, id: string) => {
    validate(event);
    const profile = catalog.find(id);
    if (profile.id === current.id) return;
    await launchProfile(profile, {
      executable: process.execPath, packaged: app.isPackaged, application: app.getAppPath(),
      root: catalog.root, disabled: process.argv.includes('--disable-extensions'),
      platform: process.platform, environment: process.env,
    });
  });
}
