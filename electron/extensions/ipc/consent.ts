import { BrowserWindow, dialog } from 'electron';
import { UI_TIMEOUT } from '../domain/workbench-ui';

/** One native, cancel-by-default question at a time. The answer only applies
 * to the original window and host generation. */
export class Consent {
  private active?: AbortController;
  private owner?: Electron.WebContents;

  bind(owner: Electron.WebContents) {
    this.owner = owner;
  }

  reset() {
    this.active?.abort();
    this.active = undefined;
  }

  async choose(message: string, detail: string, choices: string[]) {
    const window = this.owner && !this.owner.isDestroyed() ? BrowserWindow.fromWebContents(this.owner) : null;
    if (this.active || !window || window.isDestroyed() || !choices.length) return -1;
    const abort = this.active = new AbortController();
    const cancel = () => abort.abort();
    const timer = setTimeout(cancel, UI_TIMEOUT - 5000);
    window.once('closed', cancel);
    try {
      if (window.isMinimized()) window.restore();
      window.show();
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', title: 'Forge Code · Extensiones', message, detail,
        buttons: ['Cancelar', ...choices], defaultId: 0, cancelId: 0, signal: abort.signal,
      });
      return abort.signal.aborted || window.isDestroyed() || response > choices.length ? -1 : response - 1;
    } catch { return -1; }
    finally {
      clearTimeout(timer);
      window.removeListener('closed', cancel);
      if (this.active === abort) this.active = undefined;
    }
  }

  async approve(message: string, detail: string, choice: string) {
    return await this.choose(message, detail, [choice]) === 0;
  }
}
