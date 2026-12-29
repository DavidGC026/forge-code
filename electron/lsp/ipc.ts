import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { isAbsolute } from 'node:path';
import { LspManager } from '../lsp-manager';

const requests = new Set(['workspace/symbol', 'forge/revealSymbol', 'textDocument/completion', 'completionItem/resolve', 'textDocument/hover', 'textDocument/documentSymbol']);
const notifications = new Set(['textDocument/didOpen', 'textDocument/didChange', 'textDocument/didClose']);

/** Keep the process bound to the renderer that opened the workspace.
 * Switching focus must never redirect diagnostics to the focused window. */
export function registerLanguageServers(workspaces: WeakMap<WebContents, string>) {
  const servers = new WeakMap<WebContents, LspManager>();
  const owner = (event: IpcMainEvent | IpcMainInvokeEvent) =>
    event.senderFrame === event.sender.mainFrame && !event.sender.isDestroyed() ? servers.get(event.sender) : undefined;

  ipcMain.handle('lsp:start', async (event, workspace: unknown) => {
    const server = owner(event);
    if (!server || !workspace || typeof workspace !== 'string' || workspaces.get(event.sender) !== workspace) return false;
    if (!isAbsolute(workspace)) {
      await server.stop();
      return false;
    }
    return server.start(workspace);
  });
  ipcMain.handle('lsp:stop', async event => {
    await owner(event)?.stop();
    return true;
  });
  ipcMain.handle('lsp:request', (event, method: string, params: unknown) => {
    if (!requests.has(method)) throw new Error('Consulta LSP no disponible.');
    return owner(event)?.request(method, params);
  });
  ipcMain.on('lsp:notification', (event, method: string, params: unknown) => {
    if (notifications.has(method)) owner(event)?.notification(method, params);
  });

  return {
    add(contents: WebContents) {
      const server = new LspManager((method, params) => {
        if (!contents.isDestroyed()) contents.send('lsp:notification', { method, params });
      }, app.getVersion());
      servers.set(contents, server);
      contents.on('did-start-navigation', (_event, _url, inPlace, main) => {
        if (main && !inPlace) void server.stop();
      });
      contents.on('render-process-gone', () => { void server.stop(); });
      contents.once('destroyed', () => {
        servers.delete(contents);
        void server.stop();
      });
    },
    reset(contents: WebContents) {
      return servers.get(contents)?.stop();
    },
  };
}
