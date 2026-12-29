import type { BrowserWindow, WebContents } from 'electron';
import type { TerminalBridge } from '../../terminal/ipc';
import { createExtensionRuntime, type ExtensionRuntime } from '../../extensions';
import { setProfileSafeMode } from './profile';
import type { RemoteFileSystemBridge } from '../infrastructure/node-extension-file-system';
import { registerWindowRuntime } from '../ipc/window-runtime';

type Options = {
  workspace(client: WebContents): string | null;
  remote: RemoteFileSystemBridge;
  terminals: TerminalBridge;
  save: Parameters<ExtensionRuntime['configureExtensionEditors']>[1];
};

type WindowSession = {
  runtime: ExtensionRuntime;
  trust: ReturnType<ExtensionRuntime['getWorkspaceTrustStatus']>;
};

/** Only installation, persisted settings, local trust decisions and safe mode
 * span windows. A remote grant or an editor mirror always belongs to one host. */
export class ExtensionWindows {
  private windows = new Map<WebContents, WindowSession>();
  private closing = new Set<Promise<void>>();

  constructor(private readonly options: Options) {}

  add(window: BrowserWindow) {
    const web = window.webContents;
    const runtime = createExtensionRuntime(window, id => {
      for (const [other, session] of this.windows) {
        if (other !== web) session.runtime.remotePermissions.forget(id);
      }
    });
    runtime.configureExtensionWorkspace(() => this.options.workspace(web));
    runtime.configureExtensionRemoteFileSystem(this.options.remote);
    runtime.desktopFeatures.connectTerminals(this.options.terminals, () => web.isDestroyed() ? undefined : web);
    const session = { runtime, trust: runtime.getWorkspaceTrustStatus() };
    this.windows.set(web, session);
    registerWindowRuntime(window, runtime, {
      save: this.options.save,
      inventory: reason => this.refreshInventory(reason, web),
      theme: () => this.themeChanged(web),
      safeMode: (enabled, reason) => this.safeMode(enabled, reason),
      trust: () => this.trustChanged(session),
    });
    runtime.onExtensionConfigurationChanged((key, scope) => {
      for (const { runtime: peer } of this.windows.values()) {
        if (scope === 'workspace' && peer.localWorkspaceDir() !== runtime.localWorkspaceDir()) continue;
        peer.pushHostSettings();
        peer.send('ext:config:changed', { key });
      }
    });
    web.once('destroyed', () => this.remove(web));
    return runtime;
  }

  fileOperation(web: WebContents, event: import('../domain/workspace-glob').FileOperation) {
    void this.windows.get(web)?.runtime.fileOperation(event);
  }

  async beforeFileOperation(web: WebContents, event: import('../domain/workspace-glob').FileOperation) {
    const session = this.windows.get(web);
    const folder = this.options.workspace(web);
    await session?.runtime.fileOperation(event, true);
    if (web.isDestroyed() || !session || folder !== this.options.workspace(web))
      throw new Error('Se cerró la carpeta de origen.');
  }

  terminalEnvironment(web: WebContents, env: NodeJS.ProcessEnv) {
    this.windows.get(web)?.runtime.desktopFeatures.environment.apply(env);
  }

  open(window: BrowserWindow | null, uri: string) {
    if (!window || window.isDestroyed()) return Promise.resolve(false);
    return this.windows.get(window.webContents)?.runtime.desktopFeatures.links.open(uri) ?? Promise.resolve(false);
  }

  start(web: WebContents) {
    const session = this.windows.get(web);
    if (!session) return Promise.resolve();
    this.notifyWorkspace(session);
    return session.runtime.startExtensionHost();
  }

  async workspaceChanged(web: WebContents, changed: boolean) {
    const session = this.windows.get(web);
    if (!session) return false;
    const { runtime } = session;
    const workspace = runtime.workspaceProvider();
    const pending = changed && runtime.changeExtensionWorkspace();
    this.notifyWorkspace(session);
    if (pending) await pending;
    if (web.isDestroyed() || workspace !== runtime.workspaceProvider()) return false;
    runtime.desktopFeatures.workspaceReady(web, workspace);
    return true;
  }

  private notifyWorkspace(session: WindowSession) {
    session.trust = session.runtime.getWorkspaceTrustStatus();
    session.runtime.send('ext:config:changed', { key: '*' });
    session.runtime.send('ext:trust:changed', session.trust);
  }

  private async trustChanged(source: WindowSession) {
    const pending = [];
    for (const session of this.windows.values()) {
      if (session !== source && (source.trust.remote || session.trust.remote)) continue;
      const { runtime, trust } = session;
      const next = runtime.getWorkspaceTrustStatus();
      // A decision for a local parent folder can change inherited trust in a child.
      if (session !== source && next.state === trust.state && next.decided === trust.decided) continue;
      session.trust = next;
      runtime.send('ext:trust:changed', next);
      pending.push(runtime.syncExtensionHost('cambio de confianza del workspace'));
    }
    await Promise.all(pending);
  }

  private themeChanged(source: WebContents) {
    for (const [web, { runtime }] of this.windows) {
      runtime.updateHostTheme();
      if (web !== source) runtime.send('ext:inventory:changed', null);
    }
  }

  private async safeMode(enabled: boolean, reason?: string) {
    const status = setProfileSafeMode(enabled, reason);
    for (const session of this.windows.values()) {
      if (status.active) {
        session.runtime.remotePermissions.clear();
        if (session.trust.remote) this.notifyWorkspace(session);
      }
      session.runtime.send('ext:safe-mode:changed', status);
    }
    await this.refreshInventory(enabled ? 'modo seguro activado' : 'modo seguro desactivado');
    return status;
  }

  private async refreshInventory(reason: string, source?: WebContents) {
    await Promise.all([...this.windows].map(async ([web, { runtime }]) => {
      await runtime.syncExtensionHost(reason);
      if (web !== source) runtime.send('ext:inventory:changed', null);
    }));
  }

  private remove(web: WebContents) {
    const session = this.windows.get(web);
    if (!session) return;
    this.windows.delete(web);
    const closing = session.runtime.stopExtensionHost().catch(err => {
      console.warn('[forge:ext-host] Error al detener el host', err);
    }).finally(() => this.closing.delete(closing));
    this.closing.add(closing);
  }

  get active() { return this.windows.size > 0 || this.closing.size > 0; }

  async drain() {
    for (const web of this.windows.keys()) this.remove(web);
    await Promise.all(this.closing);
  }
}
