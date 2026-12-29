import { BrowserWindow, ipcMain, type WebContents } from 'electron';
import { dimensions, TerminalSessions } from './sessions';
import { startProcess, type Launch } from './process';

type Options = {
  workspace(client: WebContents): string | null;
  environment(): NodeJS.ProcessEnv;
  extend?(client: WebContents, env: NodeJS.ProcessEnv): void;
  ssh(path: string): Launch | undefined;
};

export class TerminalBridge {
  private watched = new WeakSet<WebContents>();
  readonly sessions = new TerminalSessions();
  constructor(private options: Options) {}

  observe(client: WebContents) {
    if (this.watched.has(client)) return;
    this.watched.add(client);
    const release = () => this.sessions.closeAll(client);
    client.once('destroyed', release);
    client.on('render-process-gone', release);
    client.on('did-start-navigation', (_, _url, sameDocument, main) => {
      if (main && !sameDocument) release();
    });
  }

  register() {
    const valid = ({ sender, senderFrame }: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
      senderFrame === sender.mainFrame && !!BrowserWindow.fromWebContents(sender);
    ipcMain.handle('terminal:create', (event, opts: Pick<Launch, 'cwd' | 'cols' | 'rows'>) => {
      if (!valid(event)) throw new Error('La terminal requiere una ventana de Forge.');
      const cwd = (typeof opts?.cwd === 'string' && opts.cwd) || this.options.workspace(event.sender) || undefined;
      const remote = cwd ? this.options.ssh(cwd) : undefined;
      const size = dimensions(opts?.cols ?? 0, opts?.rows ?? 0) ? { cols: opts.cols, rows: opts.rows } : {};
      // Native UI sessions cannot specify an executable or arbitrary env via IPC.
      const child = startProcess({ ...size, ...(remote ?? {
        cwd, env: this.options.environment(), extend: env => this.options.extend?.(event.sender, env),
      }) });
      this.observe(event.sender);
      return { id: this.sessions.add(event.sender, child) };
    });
    ipcMain.on('terminal:ready', (event, id: string) => {
      if (valid(event)) this.sessions.ready(event.sender, id);
    });
    ipcMain.on('terminal:active', (event, id?: string) => {
      if (valid(event)) this.sessions.activate(event.sender, id);
    });
    for (const channel of ['terminal:write', 'terminal:sendCommand']) {
      ipcMain.on(channel, (event, id: string, text: string) => {
        if (valid(event)) this.sessions.write(event.sender, id, text);
      });
    }
    ipcMain.on('terminal:resize', (event, id: string, cols: number, rows: number) => {
      if (valid(event)) this.sessions.resize(event.sender, id, cols, rows);
    });
    ipcMain.on('terminal:kill', (event, id: string) => {
      if (valid(event)) this.sessions.close(id, 'user', event.sender);
    });
  }
}
