import type { EditorCommand } from '../domain/editor-commands';
import type { VirtualPresentation } from '../domain/virtual-documents';
import type { TreeReveal } from '../domain/trees';
import { webContents, type WebContents } from 'electron';

type Pending = { window: WebContents; channel: string; finish: (ok: boolean) => void };

/** Correlate replies by editor window, channel and id. The same file may
 * be open in more than one window. Only the owner of the mirrored buffer
 * may confirm a write, and the renderer checks the original text again. */
export class EditorRequests {
  private readonly pending = new Map<number, Pending>();
  private readonly windows = new Map<string, WebContents>();
  private readonly previews = new Map<number, WebContents>();
  private readonly watching = new WeakSet<WebContents>();
  private next = 1;
  constructor(private readonly focused: () => WebContents | undefined,
    private readonly closed?: (uri: string) => void) {}

  register(web: Electron.WebContents) {
    const ipcMain = web.ipc;
    for (const channel of ['shown', 'editsApplied', 'saved', 'closed', 'treeShown', 'commandDone']) {
      ipcMain.on('ext:editor:' + channel, (event, id: number, ok: boolean) => {
        const entry = this.pending.get(id);
        if (entry?.window === event.sender && entry.channel === channel && event.senderFrame === event.sender.mainFrame) {
          entry.finish(ok === true);
        }
      });
    }
  }

  private observe(web: WebContents) {
    if (this.watching.has(web)) return;
    this.watching.add(web);
    const forget = () => {
      for (const [key, window] of this.previews) if (window === web) this.previews.delete(key);
      for (const [uri, window] of this.windows) {
        if (window !== web) continue;
        this.windows.delete(uri);
        this.closed?.(uri);
      }
      for (const entry of this.pending.values()) if (entry.window === web) entry.finish(false);
    };
    web.once('destroyed', forget);
    web.on('render-process-gone', forget);
    web.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
      if (mainFrame && !sameDocument) forget();
    });
  }

  track(web: WebContents, raw: unknown) {
    const e = raw as { uri?: unknown; kind?: unknown; document?: { uri?: unknown } };
    const uri = e?.kind === 'open' ? e.document?.uri : e?.uri;
    if (typeof uri !== 'string' || !uri) return false;
    if (e.kind === 'close') {
      if (this.windows.get(uri) !== web) return false;
      this.windows.delete(uri);
    } else if (e.kind === 'open' || e.kind === 'save' || e.kind === 'change') {
      this.observe(web);
      this.windows.set(uri, web);
    } else return false;
    return true;
  }

  cancel() {
    for (const entry of this.pending.values()) entry.finish(false);
  }

  revealTree = (tree: TreeReveal) =>
    this.send('', 'revealTree', 'treeShown', { tree }, this.focused());

  command = (command: EditorCommand, owner: string) =>
    this.send('', 'command', 'commandDone', { command, owner }, this.focused());

  prepare = (client: number, uri: string) => {
    const window = webContents.fromId(client);
    const tracked = this.windows.get(uri);
    if (!window || (tracked && tracked !== window)) return Promise.resolve(false);
    return this.send(uri, 'show', 'shown', { preserveFocus: true, asText: true }, window);
  };

  show = async (uri: string, options: { preserveFocus: boolean; viewColumn?: number; virtual?: VirtualPresentation }) => {
    const { virtual } = options;
    if (!virtual) return this.send(uri, 'show', 'shown', options, this.focused());
    const target = this.previews.get(virtual.key) ?? this.windows.get(uri) ??
      (virtual.action === 'open' ? this.focused() : undefined);
    if (!target) return false;
    if (virtual.action === 'open') this.previews.set(virtual.key, target);
    try { return await this.send(uri, 'show', 'shown', options, target); }
    finally { if (virtual.action === 'open') this.previews.delete(virtual.key); }
  };

  apply = (uri: string, edits: unknown[], expected: string) =>
    this.send(uri, 'applyEdits', 'editsApplied', { edits, expected }, this.windows.get(uri));

  close = (uri: string, expected: string, viewColumn?: number) =>
    this.send(uri, 'close', 'closed', { expected, viewColumn }, this.windows.get(uri));

  save = (uri: string, expected: string) =>
    this.send(uri, 'save', 'saved', { expected }, this.windows.get(uri));

  private send(uri: string, method: string, channel: string, payload: object, target?: WebContents) {
    if (!target || target.isDestroyed()) return Promise.resolve(false);
    const id = this.next++;
    this.observe(target);
    return new Promise<boolean>(resolve => {
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 10_000);
      timer.unref?.();
      this.pending.set(id, { window: target, channel, finish });
      try { target.send('ext:editor:' + method, { id, uri, ...payload }); }
      catch { finish(false); }
    });
  }
}
