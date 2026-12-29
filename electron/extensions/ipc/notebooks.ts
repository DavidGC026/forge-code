import { mountWebview } from './webviews/surface';
import type { OutputLayout } from '../domain/notebook-renderers';
import { BrowserWindow, webContents } from 'electron';
import { NotebookService, type NotebookOptions } from '../application/notebooks/service';
import type { BookOpen, BookRequest } from '../domain/notebook-protocol';

function mainFrame({ sender, senderFrame }: Electron.IpcMainInvokeEvent) {
  if (!sender.isDestroyed() && senderFrame === sender.mainFrame &&
      BrowserWindow.fromWebContents(sender)?.webContents === sender) return sender.id;
  throw new Error('Se requiere la ventana de Forge.');
}

export class NotebookBridge {
  readonly service: NotebookService;
  private pending = new Set<number>();
  private observed = new WeakSet<Electron.WebContents>();

  constructor(options: Omit<NotebookOptions, 'changed'>) {
    this.service = new NotebookService({
      ...options, mount: mountWebview, changed: id => this.changed(id),
      shortcut: (client, key, action) => {
        const target = webContents.fromId(client);
        if (target && !target.isDestroyed() && BrowserWindow.fromWebContents(target)?.webContents === target)
          target.send('ext:notebooks:shortcut', key, action);
      },
    });
  }

  ready(client: Electron.WebContents, workspace: string | null) {
    const id = client.id;
    if (!this.observed.has(client)) {
      this.observed.add(client);
      client.once('destroyed', () => this.service.disconnect(id));
      client.on('render-process-gone', () => this.service.detach(id));
      client.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
        if (mainFrame && !sameDocument) this.service.detach(id);
      });
    }
    this.service.disconnect(id, workspace ?? undefined);
    this.changed(id);
  }

  register(web: Electron.WebContents) {
    const ipcMain = web.ipc;
    ipcMain.handle('ext:notebooks:choices', (event, file: string) => this.service.choices(mainFrame(event), file));
    ipcMain.handle('ext:notebooks:open', (event, query: BookOpen) => this.service.open(mainFrame(event), query));
    ipcMain.handle('ext:notebooks:snapshot', event => this.service.snapshot(mainFrame(event)));
    ipcMain.handle('ext:notebooks:layout', (event, query: OutputLayout) => {
      const client = mainFrame(event);
      const [width, height] = BrowserWindow.fromWebContents(event.sender)!.getContentSize();
      if (query?.bounds) {
        const zoom = event.sender.getZoomFactor();
        const { x, y, width: w, height: h } = query.bounds;
        if (![x, y, w, h].every(Number.isSafeInteger)) return false;
        query.bounds = { x: Math.ceil(x * zoom), y: Math.ceil(y * zoom),
          width: Math.floor(w * zoom), height: Math.floor(h * zoom) };
      }
      return this.service.outputs.layout(client, query, width, height);
    });
    ipcMain.handle('ext:notebooks:request', (event, query: BookRequest) => this.service.request(mainFrame(event), query));
  }

  private changed(id: number) {
    if (this.pending.has(id)) return;
    this.pending.add(id);
    setTimeout(() => {
      this.pending.delete(id);
      const target = webContents.fromId(id);
      if (!target || target.isDestroyed() || BrowserWindow.fromWebContents(target)?.webContents !== target) return;
      target.send('ext:notebooks:changed', this.service.snapshot(id));
    }, 24);
  }
}
