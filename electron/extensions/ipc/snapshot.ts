import { BrowserWindow, ipcMain } from 'electron';

/** Read a revisioned snapshot on mount, then coalesce updates so a bulk
 * operation cannot issue one broadcast per file or registered provider. */
export function publishSnapshot<T>(channel: string, snapshot: () => T, delay = 50) {
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  return {
    register() {
      ipcMain.handle(channel + ':snapshot', ({ sender, senderFrame }) => {
        if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame) {
          throw new Error('Se requiere una ventana de Forge.');
        }
        return snapshot();
      });
    },
    changed() {
      if (scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = undefined;
        const payload = snapshot();
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel + ':changed', payload);
        }
      }, delay);
    },
  };
}
