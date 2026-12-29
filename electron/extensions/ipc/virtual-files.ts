import { BrowserWindow, dialog } from 'electron';
import { promises as fs } from 'node:fs';
import type { ExtensionHost } from '../application/ports/extension-host';
import { MountService } from '../application/virtual-fs/service';
import { publishSnapshot } from './snapshot';

export function bindMounts(host: () => ExtensionHost,
  options: Omit<ConstructorParameters<typeof MountService>[0], 'send' | 'changed'>,
  open: ConstructorParameters<typeof MountService>[1]) {
  let registered = false;
  const service = new MountService({
    ...options,
    send: (owner, payload) => host().request('features.event', { name: 'mounts', payload },
      { extensionId: owner, timeoutMs: 9500 }),
    changed: () => { if (registered) feed.changed(); },
  }, open);
  const feed = publishSnapshot('ext:mounts', () => service.snapshot(), 32);
  return {
    service,
    register(web: Electron.WebContents) {
      const ipcMain = web.ipc;
      feed.register(web);
      ipcMain.handle('ext:mounts:request', ({ sender, senderFrame }, query) => {
        if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame)
          throw new Error('Se requiere una ventana de Forge.');
        return service.request(query);
      });
      ipcMain.handle('ext:mounts:saveCopy', async ({ sender, senderFrame }, content) => {
        const window = BrowserWindow.fromWebContents(sender);
        if (!window || senderFrame !== sender.mainFrame || typeof content !== 'string' ||
            content.length > 32 * 1024 * 1024 || Buffer.from(content).toString() !== content)
          throw new Error('No se pudo preparar la copia del texto.');
        const result = await dialog.showSaveDialog(window, {
          title: 'Guardar una copia local en un archivo nuevo', defaultPath: 'copia.txt',
        });
        if (result.canceled || !result.filePath) return false;
        try { await fs.writeFile(result.filePath, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 }); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Elige un nombre de archivo nuevo para la copia.');
          throw error;
        }
        return true;
      });
      registered = true;
    },
  };
}
