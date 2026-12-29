import { BrowserWindow, ipcMain, webContents } from 'electron';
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
    this.service = new NotebookService({ ...options, changed: id => this.changed(id) });
  }

  ready(client: Electron.WebContents, workspace: string | null) {
    const id = client.id;
    if (!this.observed.has(client)) {
      this.observed.add(client);
      client.once('destroyed', () => this.service.disconnect(id));
    }
    this.service.disconnect(id, workspace ?? undefined);
    this.changed(id);
  }

  register() {
    ipcMain.handle('ext:notebooks:choices', (event, file: string) => this.service.choices(mainFrame(event), file));
    ipcMain.handle('ext:notebooks:open', (event, query: BookOpen) => this.service.open(mainFrame(event), query));
    ipcMain.handle('ext:notebooks:snapshot', event => this.service.snapshot(mainFrame(event)));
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
