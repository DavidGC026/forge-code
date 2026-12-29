import { BrowserWindow, ipcMain } from 'electron';
import { ExtensionUpdates } from '../application/extension-updates';
import { publishSnapshot } from './snapshot';

export function bindUpdates(ports: Omit<ConstructorParameters<typeof ExtensionUpdates>[0], 'changed'>) {
  let registered = false;
  const updates = new ExtensionUpdates({ ...ports, changed: () => { if (registered) feed.changed(); } });
  const feed = publishSnapshot('ext:updates', () => updates.snapshot());
  return {
    updates,
    register() {
      feed.register();
      ipcMain.handle('ext:updates:request', ({ sender, senderFrame }, input) => {
        if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame)
          throw new Error('Se requiere una ventana de Forge.');
        return updates.request(input);
      });
      registered = true;
    },
  };
}
