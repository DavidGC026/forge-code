import { clipboard, type BrowserWindow, type WebContents } from 'electron';
import { WorkbenchUi } from '../application/workbench-ui';
import type { UiAction, UiHostEvent } from '../domain/workbench-ui';

/** Bind the question queue to one Forge window. Another window must never
 * duplicate an input or acknowledge a clipboard prompt on its behalf. */
export class WorkbenchUiBridge {
  private readonly windows = new Set<WebContents>();
  private target?: WebContents;
  private current?: WebContents;
  private scheduled?: ReturnType<typeof setTimeout>;
  readonly service: WorkbenchUi;

  constructor(trusted: () => boolean, callback: (owner: string, event: UiHostEvent) => Promise<unknown>) {
    this.service = new WorkbenchUi({
      changed: () => this.schedule(),
      canInteract: () => {
        if (!this.service.snapshot().prompts.length) this.target = this.current;
        return !!this.target && !this.target.isDestroyed();
      },
      clipboard, trusted, callback,
    });
  }

  register(web: Electron.WebContents) {
    const ipcMain = web.ipc;
    ipcMain.handle('ext:ui:snapshot', ({ sender }) => this.stateFor(sender));
    ipcMain.handle('ext:ui:act', ({ sender, senderFrame }, action: UiAction) => {
      if (!this.windows.has(sender) || senderFrame !== sender.mainFrame) return { ok: false };
      if (this.target !== sender && this.service.snapshot().prompts.some(item => item.key === action?.key)) {
        return { ok: false };
      }
      return this.service.act(action);
    });
  }

  observe(window: BrowserWindow) {
    const web = window.webContents;
    this.windows.add(web);
    this.current = web;
    window.on('focus', () => { this.current = web; });
    const dismiss = () => {
      if (this.target !== web) return;
      this.service.dismiss();
      this.target = undefined;
    };
    web.on('render-process-gone', dismiss);
    web.on('did-start-navigation', (_e, _url, sameDocument, mainFrame) => {
      if (mainFrame && !sameDocument) dismiss();
    });
    web.once('destroyed', () => {
      dismiss();
      this.windows.delete(web);
      if (this.current === web) this.current = this.windows.values().next().value;
    });
  }

  private stateFor(web: WebContents) {
    if (!this.windows.has(web)) throw new Error('Ventana desconocida.');
    const state = this.service.snapshot();
    if (web !== this.target) state.prompts = [];
    if (web !== this.current) state.reveal = undefined;
    return state;
  }

  private schedule() {
    if (this.scheduled) return;
    this.scheduled = setTimeout(() => {
      this.scheduled = undefined;
      for (const web of this.windows) {
        if (!web.isDestroyed()) web.send('ext:ui:changed', this.stateFor(web));
      }
    }, 40);
  }
}
