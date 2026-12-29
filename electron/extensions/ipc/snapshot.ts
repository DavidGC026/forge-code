import { BrowserWindow, ipcMain } from 'electron';

/** Read a revisioned snapshot on mount, then coalesce updates so a bulk
 * operation cannot issue one broadcast per file or registered provider. */
export function publishSnapshot<T>(channel: string, snapshot: () => T, delay = 50) {
  let owner: Electron.WebContents | undefined;
  let registered = false;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  return {
    // The update policy belongs to the profile. All runtime feeds instead
    // register on the editor window that owns their host and snapshot.
    register(web?: Electron.WebContents) {
      registered = true;
      owner = web;
      (web?.ipc ?? ipcMain).handle(channel + ':snapshot', ({ sender, senderFrame }) => {
        if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame) {
          throw new Error('Se requiere una ventana de Forge.');
        }
        return snapshot();
      });
    },
    changed() {
      if (!registered || scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = undefined;
        const payload = snapshot();
        if (owner) {
          if (!owner.isDestroyed()) owner.send(channel + ':changed', payload);
          return;
        }
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel + ':changed', payload);
        }
      }, delay);
    },
  };
}
