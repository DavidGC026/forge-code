import { BrowserWindow, ipcMain, shell } from 'electron';
import { Consent } from './consent';
import { UriService, type UriOwner } from '../application/uri-service';
import type { UriRegistration } from '../domain/extension-uri';
import { ScmService, type ScmContribution } from '../application/scm-service';
import type { ExtensionHost } from '../application/ports/extension-host';
import type { ExtensionFileSystem, ExtensionFileSystemPort } from '../application/extension-file-system';
import type { ScmRequest, ScmUpdate } from '../domain/scm';
import { publishSnapshot } from './snapshot';

type Options = {
  host: ExtensionHost;
  trusted(): boolean;
  activate(owner: string, reason: string): Promise<void>;
  access: ExtensionFileSystem;
  fs: ExtensionFileSystemPort;
};

/** Desktop integrations share the host generation and the window boundary. */
export class DesktopFeatures {
  private readonly consent = new Consent();
  readonly links: UriService;
  private scm: ScmService;
  private scmFeed = publishSnapshot('ext:scm', () => this.scm.snapshot(), 16);

  constructor(options: Options) {
    this.links = new UriService({
      trusted: options.trusted, activate: options.activate,
      approve: (message, detail, choice) => this.consent.approve(message, detail, choice),
      open: url => shell.openExternal(url),
      deliver: (owner, payload) => options.host.request('features.event', { name: 'uri', payload },
        { extensionId: owner, timeoutMs: 15_000 }),
    });
    this.scm = new ScmService({
      trusted: options.trusted, fs: options.fs, changed: () => this.scmFeed.changed(),
      authorise: (owner, target) => options.access.authorise(owner, target, 'read'),
      send: (owner, payload) => options.host.request('features.event', { name: 'scm', payload },
        { extensionId: owner, timeoutMs: 15_000 }),
    });
  }

  begin(records: (ScmContribution & UriOwner)[]) {
    this.consent.reset();
    this.links.begin(records);
    this.scm.begin(records);
  }
  handle(owner: string, method: string, data: unknown) {
    if (method === 'features.uri') return this.links.register(owner, data as UriRegistration);
    if (method === 'features.openExternal') return this.links.open((data as { value?: string })?.value, owner);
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
