import { BrowserWindow, ipcMain } from 'electron';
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
    register() {
      feed.register();
      ipcMain.handle('ext:mounts:request', ({ sender, senderFrame }, query) => {
        if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame)
          throw new Error('Se requiere una ventana de Forge.');
        return service.request(query);
      });
      registered = true;
    },
  };
}
