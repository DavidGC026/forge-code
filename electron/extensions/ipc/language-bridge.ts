import { BrowserWindow, type WebContents } from 'electron';
import { LanguageService } from '../application/language-service';
import type { ExtensionHost } from '../application/ports/extension-host';
import type { RevealQuery } from '../domain/navigation';
import type { ActionQuery, ProviderOutput, ProviderQuery } from '../domain/providers';
import { publishSnapshot } from './snapshot';

export class LanguageBridge {
  private readonly watched = new WeakSet<WebContents>();
  private ids: string[] = [];
  private readonly feed = publishSnapshot('ext:providers', () => this.service.snapshot());
  readonly service: LanguageService;

  constructor(host: ExtensionHost, version: (uri: string) => number | undefined,
    authorise: (owner: string, target: string) => Promise<string>,
    confirmWebLink: (owner: string, target: string) => Promise<boolean>,
    private readonly activateSymbols: () => Promise<void>, canPaste: (owner: string) => boolean) {
    this.service = new LanguageService({
      version, authorise, confirmWebLink, canPaste,
      changed: () => this.feed.changed(),
      request: (owner, query) => host.request('languages.provide', query, {
        extensionId: owner, timeoutMs: 10_000,
      }) as Promise<ProviderOutput | null>,
      invoke: (owner, id, handle) => host.request('languages.invoke', { id, handle }, { extensionId: owner }),
      cancel: (owner, requestId) => {
        void host.request('languages.cancel', { requestId }, { extensionId: owner }).catch(() => undefined);
      },
    });
  }

  languages(extra: string[]) {
    return [...new Set(['plaintext', ...this.ids, ...extra])].sort();
  }

  register(web: Electron.WebContents) {
    const ipcMain = web.ipc;
    this.feed.register(web);
    ipcMain.handle('ext:providers:activateSymbols', event =>
      event.senderFrame === web.mainFrame ? this.activateSymbols() : undefined);
    ipcMain.handle('ext:providers:provide', ({ sender, senderFrame }, query: ProviderQuery) => {
      if (senderFrame !== sender.mainFrame || !BrowserWindow.fromWebContents(sender)) return null;
      if (!this.watched.has(sender)) {
        this.watched.add(sender);
        const id = sender.id;
        sender.once('destroyed', () => this.service.close(id));
        sender.on('render-process-gone', () => this.service.close(id));
      }
      return this.service.provide(sender.id, query);
    });
    ipcMain.handle('ext:providers:reveal', ({ sender, senderFrame }, query: RevealQuery) => {
      if (senderFrame !== sender.mainFrame || !BrowserWindow.fromWebContents(sender)) return null;
      return this.service.reveal(sender.id, query);
    });
    ipcMain.handle('ext:providers:invoke', ({ sender, senderFrame }, query: ActionQuery) => {
      if (senderFrame !== sender.mainFrame || !BrowserWindow.fromWebContents(sender)) return false;
      return this.service.invoke(sender.id, query);
    });
    ipcMain.on('ext:providers:cancel', (event, id: number) => {
      if (Number.isSafeInteger(id)) this.service.cancel(event.sender.id, id);
    });
    ipcMain.on('ext:providers:languages', ({ sender, senderFrame }, ids: string[]) => {
      if (senderFrame !== sender.mainFrame || !Array.isArray(ids)) return;
      this.ids = ids.slice(0, 2000).filter(id => typeof id === 'string' && id.length <= 256);
    });
  }
}
