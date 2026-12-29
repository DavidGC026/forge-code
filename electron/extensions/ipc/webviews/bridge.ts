import { BrowserWindow, webContents } from 'electron';
import { WebviewService } from '../../application/webview-service';
import type { OpenWith } from '../../domain/custom-editors';
import type { WebRequest } from '../../domain/webviews';
import { mountWebview } from './surface';

type Options = Omit<ConstructorParameters<typeof WebviewService>[0], 'mount' | 'changed' | 'client'>;
function windowFor(sender: Electron.WebContents) {
  const win = BrowserWindow.fromWebContents(sender);
  return win && !win.isDestroyed() && win.webContents === sender ? win : undefined;
}

export class WebviewBridge {
  readonly service: WebviewService;
  private pending = new Set<number>();
  readonly ready = new WeakMap<Electron.WebContents, string>();
  private observing = new WeakSet<Electron.WebContents>();
  focused?: () => Electron.WebContents | undefined;

  constructor(options: Options) {
    this.service = new WebviewService({
      ...options, mount: mountWebview, changed: id => this.changed(id),
      shortcut: (client, key, action) => {
        const wc = webContents.fromId(client);
        if (wc && !wc.isDestroyed() && windowFor(wc)) wc.send('ext:webviews:shortcut', key, action);
      },
      client: () => {
        const wc = this.focused?.();
        if (!wc || wc.isDestroyed() || !windowFor(wc)) return;
        this.observe(wc);
        return wc.id;
      },
    });
  }

  observe(wc: Electron.WebContents) {
    if (!this.observing.has(wc)) {
      this.observing.add(wc);
      const id = wc.id;
      wc.once('destroyed', () => this.service.disconnect(id));
      const stale = () => { this.ready.delete(wc); this.service.disconnect(id); };
      wc.on('render-process-gone', stale);
      wc.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
        if (mainFrame && !sameDocument) stale();
      });
    }
  }

  register(web: Electron.WebContents) {
    const ipcMain = web.ipc;
    ipcMain.handle('ext:webviews:choices', ({ sender, senderFrame }, file: string) =>
      windowFor(sender) && senderFrame === sender.mainFrame ? this.service.resolver.choices(file) : []);
    ipcMain.handle('ext:webviews:open', ({ sender, senderFrame }, owner: string, selection: OpenWith) => {
      if (!windowFor(sender) || senderFrame !== sender.mainFrame) return false;
      this.observe(sender);
      return this.service.resolver.custom(sender.id, owner, selection);
    });
    ipcMain.handle('ext:webviews:resolve', ({ sender, senderFrame }, owner: string, type: string) => {
      if (!windowFor(sender) || senderFrame !== sender.mainFrame) return false;
      this.observe(sender);
      return this.service.resolver.sidebar(sender.id, owner, type);
    });
    ipcMain.handle('ext:webviews:snapshot', ({ sender, senderFrame }) => {
      if (senderFrame === sender.mainFrame && windowFor(sender)) return this.service.snapshot(sender.id);
      throw new Error('Se requiere la ventana de Forge.');
    });
    ipcMain.handle('ext:webviews:request', ({ sender, senderFrame }, query: WebRequest) => {
      const win = windowFor(sender);
      if (!win || senderFrame !== sender.mainFrame) return false;
      const [width, height] = win.getContentSize();
      if (query?.action === 'layout' && query.bounds) {
        const zoom = sender.getZoomFactor();
        const { x, y, width: w, height: h } = query.bounds;
        if (![x, y, w, h].every(Number.isSafeInteger)) return false;
        query.bounds = {
          x: Math.ceil(x * zoom), y: Math.ceil(y * zoom),
          width: Math.floor(w * zoom), height: Math.floor(h * zoom),
        };
      }
      return this.service.request(sender.id, query, width, height);
    });
  }

  private changed(id: number) {
    if (this.pending.has(id)) return;
    this.pending.add(id);
    setTimeout(() => {
      this.pending.delete(id);
      const client = webContents.fromId(id);
      if (client && !client.isDestroyed() && windowFor(client)) {
        client.send('ext:webviews:changed', this.service.snapshot(id));
      }
    }, 12);
  }
}
