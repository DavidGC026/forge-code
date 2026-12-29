import { BrowserWindow, ipcMain } from 'electron';
import { ScmService, type ScmContribution } from '../application/scm-service';
import type { ExtensionHost } from '../application/ports/extension-host';
import type { ExtensionFileSystem, ExtensionFileSystemPort } from '../application/extension-file-system';
import type { ScmRequest, ScmUpdate } from '../domain/scm';
import { publishSnapshot } from './snapshot';

type Options = {
  host: ExtensionHost;
  trusted(): boolean;
  access: ExtensionFileSystem;
  fs: ExtensionFileSystemPort;
};

/** Desktop integrations share the host generation and the window boundary. */
export class DesktopFeatures {
  private scm: ScmService;
  private scmFeed = publishSnapshot('ext:scm', () => this.scm.snapshot(), 16);

  constructor(options: Options) {
    this.scm = new ScmService({
      trusted: options.trusted, fs: options.fs, changed: () => this.scmFeed.changed(),
      authorise: (owner, target) => options.access.authorise(owner, target, 'read'),
      send: (owner, payload) => options.host.request('features.event', { name: 'scm', payload },
        { extensionId: owner, timeoutMs: 15_000 }),
    });
  }

  begin(records: ScmContribution[]) { this.scm.begin(records); }
  handle(owner: string, method: string, data: unknown) {
    if (method === 'features.scm') return this.scm.update(owner, data as ScmUpdate);
    return false;
  }

  register() {
    this.scmFeed.register();
    ipcMain.handle('ext:scm:request', ({ sender, senderFrame }, query: ScmRequest) => {
      if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame) return null;
      return this.scm.request(query);
    });
  }
}
