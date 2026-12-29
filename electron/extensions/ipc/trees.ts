import { BrowserWindow, type WebContents } from 'electron';
import { TreeService } from '../application/tree-service';
import type { ExtensionHost } from '../application/ports/extension-host';
import type { TreeRequest } from '../domain/trees';
import { publishSnapshot } from './snapshot';

export class TreeBridge {
  private watched = new WeakSet<WebContents>();
  private feed = publishSnapshot('ext:trees', () => this.service.snapshot(), 16);
  readonly service: TreeService;

  constructor(host: ExtensionHost, activate: (view: string) => Promise<unknown>) {
    this.service = new TreeService({
      activate, changed: () => this.feed.changed(),
      send: (owner, request) => host.request('window.treeEvent', request, { extensionId: owner, timeoutMs: 10_000 }),
    });
  }

  register(web: Electron.WebContents) {
    const ipcMain = web.ipc;
    this.feed.register(web);
    ipcMain.handle('ext:trees:request', ({ sender, senderFrame }, query: TreeRequest) => {
      if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame) return null;
      if (!this.watched.has(sender)) {
        this.watched.add(sender);
        const id = sender.id;
        const close = () => this.service.close(id);
        sender.once('destroyed', close);
        sender.on('render-process-gone', close);
        sender.on('did-start-navigation', (_, _url, sameDocument, main) => {
          if (main && !sameDocument) close();
        });
      }
      return this.service.request(sender.id, query);
    });
  }
}
