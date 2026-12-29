import { registerSshProfile } from './ssh-profile';
import { confirmSsh } from './ssh-approval';
import { registerRecommendations } from './recommendations';
import { app, BrowserWindow } from 'electron';
import { EditorRequests } from './editor-requests';
import { RpcError } from '../domain/rpc-protocol';

import type { ExtensionRuntime } from '../../extensions';
import {
  catalogVersions, checkExtensionUpdates, getOpenVsxDetail, getSafeModeStatus,
  jsonResources, SafeModeError, searchOpenVsx,
} from '../composition/profile';

type Actions = {
  save: Parameters<ExtensionRuntime['configureExtensionEditors']>[1];
  inventory(reason: string): Promise<void>;
  theme(): void;
  safeMode(enabled: boolean, reason?: string): Promise<ReturnType<typeof getSafeModeStatus>>;
  trust(): Promise<void>;
};

export function registerWindowRuntime(window: BrowserWindow, runtime: ExtensionRuntime, actions: Actions) {
  const web = window.webContents;
  const ipcMain = web.ipc;
  const {
    sshExecution, mountBridge, editorOverlays, extensionUiBridge, extensionHealth, languageBridge,
    syncExtensionEditors, configureExtensionEditors, syncExtensionDocument,
    resolveExtensionMessage, desktopFeatures, treeBridge, getExtensionActivationReport,
    fireExtensionActivation, getExtensionCommandRegistry, executeExtensionCommand,
    getExtensionHostState, onExtensionHostEvent, restartExtensionHost, listExtensions,
    setActiveTheme, setProductIconTheme, setActiveIconTheme, installVsix, rollbackExtension,
    installFromOpenVsx, setExtensionEnabled, uninstallExtension, getWorkspaceTrustStatus,
    setWorkspaceTrusted, listConfiguration, setConfigurationValue,
  } = runtime;
  let trustUpdate = Promise.resolve();
  runtime.onWorkspaceTrustChanged(() => { trustUpdate = actions.trust(); });
  extensionUiBridge.observe(window);
  extensionUiBridge.register(web);
  mountBridge.register(web);
  desktopFeatures.register(web);
  treeBridge.register(web);
  editorOverlays.register(web);
  languageBridge.register(web);

  ipcMain.handle('ext:installVsix', async () => {
    const result = await installVsix(window);
    if (result) await actions.inventory('instalación de VSIX');
    return result;
  });

  registerRecommendations(web, visibleWorkspace, getWorkspaceTrustStatus);
  ipcMain.handle('ext:versions', (_event, id: string) => catalogVersions(id));

  ipcMain.handle('ext:installFromOpenVsx', async (_event, extensionId: string, choice?: import('../domain/catalog').CatalogChoice) => {
    if (typeof extensionId !== 'string' || !extensionId.trim()) {
      throw new Error('Identificador de extensión requerido.');
    }
    let changed = false;
    try {
      return await installFromOpenVsx(extensionId, choice, () => { changed = true; });
    } finally {
      if (changed) await actions.inventory('instalación desde Open VSX');
    }
  });

  ipcMain.handle('ext:searchOpenVsx', async (_event, query: string, size?: number, offset?: number) => {
    if (typeof query !== 'string') throw new Error('Consulta de búsqueda inválida.');
    return searchOpenVsx(query, size, offset);
  });

  ipcMain.handle('ext:detail', async (_event, extensionId: string, version?: string) => {
    if (typeof extensionId !== 'string' || !extensionId.trim()) {
      throw new Error('Identificador de extensión requerido.');
    }
    return getOpenVsxDetail(extensionId, version);
  });

  ipcMain.handle('ext:jsonSchemas', ({ sender, senderFrame }) => {
    if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame) throw new Error('Se requiere una ventana de Forge.');
    return jsonResources();
  });

  ipcMain.handle('ext:list', async () => {
    return listExtensions();
  });

  ipcMain.handle('ext:uninstall', async (_event, id: string) => {
    if (typeof id !== 'string' || !id) return false;
    const changed = uninstallExtension(id);
    if (changed) await actions.inventory('extensión desinstalada');
    return changed;
  });

  ipcMain.handle('ext:setEnabled', async (_event, id: string, enabled: boolean) => {
    if (typeof id !== 'string' || !id) return false;
    const changed = setExtensionEnabled(id, enabled !== false);
    if (changed) await actions.inventory('cambio de extensiones habilitadas');
    return changed;
  });

  ipcMain.handle('ext:checkUpdates', async () => {
    return checkExtensionUpdates();
  });

  ipcMain.handle('ext:config:list', async () => {
    return listConfiguration();
  });

  ipcMain.handle(
    'ext:config:set',
    async (_event, key: string, value: unknown, scope?: string, language?: string) => {
      if (typeof key !== 'string' || !key.trim()) {
        throw new Error('Clave de setting requerida.');
      }
      setConfigurationValue(key, value, scope === 'workspace' ? 'workspace' : 'user', language);
      return true;
    },
  );
  // ── Extension host ─────────────────────────────────────────────────────
  // The renderer never talks to the host directly (design §1.2): it observes
  // state through these channels and main stays the only broker.

  extensionHealth.register(web, () => ({
    forgeVersion: app.getVersion(), host: getExtensionHostState(), safeMode: getSafeModeStatus().active,
    activation: getExtensionActivationReport(), installed: listExtensions().extensions,
  }));

  onExtensionHostEvent((event) => {
    // The workbench listens to state. Diagnostics have a bounded, on-demand
    // feed and raw notifications may contain data belonging to another panel.
    if (event.type !== 'state') return;
    runtime.send('ext:host:event', event);
  });

  ipcMain.handle('ext:host:state', async () => getExtensionHostState());

  ipcMain.handle('ext:host:restart', async () => restartExtensionHost());

  ipcMain.handle('ext:host:commands', async () => getExtensionCommandRegistry());

  ipcMain.handle('ext:host:activation', async () => getExtensionActivationReport());

  // Safe Mode. Entering must work even when the host is wedged, so nothing
  // here waits on it: the decision is main's and the host follows.
  ipcMain.handle('ext:safe-mode:status', async () => getSafeModeStatus());

  ipcMain.handle('ext:safe-mode:set', async (_event, enabled: boolean, reason?: string) => {
    try {
      const status = await actions.safeMode(Boolean(enabled), reason);
      return { ok: true as const, status };
    } catch (err) {
      if (err instanceof SafeModeError) {
        return { ok: false as const, error: err.message, status: getSafeModeStatus() };
      }
      throw err;
    }
  });
  // The user answered (or dismissed) an extension's message. `send`, not
  // `invoke`: the renderer has nothing to wait for, and the host's promise is
  // resolved on this side.
  ipcMain.on('ext:host:message:respond', (_event, id: number, selection: string | null) => {
    if (typeof id !== 'number') return;
    resolveExtensionMessage(id, typeof selection === 'string' ? selection : null);
  });

  // `onLanguage:` is a workbench fact — which language the user is looking at
  // — so the renderer reports it and main decides who that wakes up. Fire and
  // forget: opening a file must not wait on an extension, nor fail with it.
  // The renderer's buffers, mirrored for extensions. `send`, not `invoke`:
  // typing must never wait on the extension subsystem.
  const editorRequests = new EditorRequests(() => web.isDestroyed() ? undefined : web,
    uri => syncExtensionDocument({ kind: 'close', uri }));
  editorRequests.register(web);
  configureExtensionEditors(editorRequests, actions.save);

  ipcMain.handle('ext:documents:prepareSave', (event, uri: string, version: number, reason: number) =>
    event.senderFrame === web.mainFrame ? runtime.prepareSave(uri, version, reason) : null);

  ipcMain.on('ext:documents:sync', (event, payload: unknown) => {
    if (editorRequests.track(event.sender, payload)) syncExtensionDocument(payload);
  });

  ipcMain.on('ext:editors:sync', (_event, payload: unknown) => {
    syncExtensionEditors(payload);
  });

  ipcMain.on('ext:activate:language', (_event, language: string) => {
    if (typeof language !== 'string' || !language) return;
    void fireExtensionActivation({ kind: 'language', language });
  });

  // Extension commands run in the host, but the renderer is what triggers
  // them (palette, keybinding, menu). The error is flattened to a typed body
  // so it survives the IPC boundary as data instead of a rejected invoke the
  // renderer would only see as a string.
  ipcMain.handle('ext:command:execute', async (_event, command: string, args: unknown[] = []) => {
    try {
      const result = await executeExtensionCommand(command, Array.isArray(args) ? args : []);
      return { ok: true as const, result };
    } catch (err) {
      const code = err instanceof RpcError ? err.code : 'ACTIVATION_FAILED';
      return { ok: false as const, error: { code, message: (err as Error).message } };
    }
  });

  ipcMain.handle('ext:trust:status', async () => {
    return getWorkspaceTrustStatus();
  });

  function visibleWorkspace() {
    return runtime.workspaceProvider() ?? undefined;
  }

  registerSshProfile(web, sshExecution, visibleWorkspace, () => runtime.send('ext:trust:changed', getWorkspaceTrustStatus()));

  ipcMain.handle('ext:ssh:permission', async (event, workspace: string, id: string, version: string, allow: boolean) => {
    if (!workspace || !id || !version || typeof workspace !== 'string' || typeof id !== 'string' ||
        typeof version !== 'string' || typeof allow !== 'boolean' || event.senderFrame !== event.sender.mainFrame ||
        visibleWorkspace() !== workspace) throw new Error('La solicitud SSH no corresponde a esta ventana.');
    const changed = await sshExecution.change(workspace, id, version, allow,
      info => confirmSsh(event, workspace, () => visibleWorkspace(), info));
    if (changed) runtime.send('ext:trust:changed', getWorkspaceTrustStatus());
    return changed;
  });

  ipcMain.handle('ext:trust:grant', async (event, expected?: string) => {
    const previous = getWorkspaceTrustStatus();
    if (expected !== undefined && expected !== previous.workspace) throw new Error('Cambió la carpeta activa.');
    if (previous.remote && previous.workspace) {
      if (expected !== previous.workspace) throw new Error('Se requiere confirmar la carpeta SSH exacta.');
      if (!await confirmSsh(event, expected, () => visibleWorkspace())) return getWorkspaceTrustStatus();
    }
    const status = setWorkspaceTrusted(true);
    await trustUpdate;
    return status;
  });

  ipcMain.handle('ext:trust:revoke', async () => {
    const status = setWorkspaceTrusted(false);
    await trustUpdate;
    return status;
  });

  ipcMain.handle('ext:rollback', async (_event, id: string) => {
    if (typeof id !== 'string' || !id) {
      throw new Error('Identificador de extensión requerido.');
    }
    const result = rollbackExtension(id);
    await actions.inventory('versión restaurada');
    return result;
  });

  ipcMain.handle('ext:setActiveTheme', async (_event, themeId: string | null) => {
    setActiveTheme(typeof themeId === 'string' && themeId ? themeId : null);
    actions.theme();
    return true;
  });

  ipcMain.handle('ext:setProductIconTheme', (_, id: string | null) => {
    setProductIconTheme(typeof id === 'string' && id.length <= 192 ? id : null);
    actions.theme();
    return true;
  });

  ipcMain.handle('ext:setActiveIconTheme', async (_event, iconThemeId: string | null) => {
    setActiveIconTheme(typeof iconThemeId === 'string' && iconThemeId ? iconThemeId : null);
    actions.theme();
    return true;
  });
}
