import { contextBridge, ipcRenderer } from 'electron';
import { BufferedStartupEvent } from './buffered-startup-event';
import { isLspObject, readDiagnostics } from './contracts/lsp';
import { isAiStreamEvent, isClaudeRequest } from './contracts/workbench';
import type { ElectronAPI } from './contracts/desktop-api';
import type { AIMessage, AiStreamEvent, ClaudeArgs, ClaudeCommand, ClaudeReply, ClaudeIdeEditorState,
  ClaudeIdeSelection, FsChangeEvent } from './contracts/workbench';
import type { CatalogChoice } from './extensions/domain/catalog';
import type {
  WorkspaceTrustStatus, ExtensionHostEventPayload, ExtensionCommandRegistration, EditorSyncPayload,
  EditorApplyEditsRequest, EditorShowRequest, DocumentSyncPayload, SafeModeStatus,
  ExtensionHostMessage, ExtensionActivationReport,
} from './contracts/extension-api';

function extensionFeed<T>(channel: string) {
  return {
    snapshot: (): Promise<T> => ipcRenderer.invoke(channel + ':snapshot'),
    onChange: (fn: (state: T) => void) => {
      const handler = (_: Electron.IpcRendererEvent, state: T) => fn(state);
      ipcRenderer.on(channel + ':changed', handler);
      return { dispose: () => { ipcRenderer.removeListener(channel + ':changed', handler); } };
    },
  };
}

// We track the wrapped IPC handlers per user-supplied callback so that
// offFsChanged() can remove the right listener.
const fsChangedHandlers = new WeakMap<
  (event: FsChangeEvent) => void,
  (_event: unknown, payload: FsChangeEvent) => void
>();
const allFsChangedHandlers = new Set<(_event: unknown, payload: FsChangeEvent) => void>();

// Main can finish loading before React registers its restore effect. Keep
// this listener alive from preload startup, independently of UI lifetimes.
const workspaceRestore = new BufferedStartupEvent<string>((error) => {
  console.error('[forge] onWorkspaceRestore callback error:', error);
});
ipcRenderer.on('workspace:restore', (_event, workspacePath: unknown) => {
  if (typeof workspacePath === 'string' && workspacePath) workspaceRestore.publish(workspacePath);
});

contextBridge.exposeInMainWorld('electronAPI', {
  // Dialog
  openFolder: () => ipcRenderer.invoke('dialog:openFolder'),
  remote: {
    connect: (args: { target: string; path: string }) =>
      ipcRenderer.invoke('remote:connect', args),
    browse: (args: { target: string; path: string }) =>
      ipcRenderer.invoke('remote:browse', args),
  },
  // File System
  readDirectory: (dirPath: string) => ipcRenderer.invoke('fs:readDirectory', dirPath),
  readFile: (filePath: string) => ipcRenderer.invoke('fs:readFile', filePath),
  readImageDataUrl: (filePath: string) =>
    ipcRenderer.invoke('fs:readImageDataUrl', filePath),
  writeFile: (filePath: string, content: string) => ipcRenderer.invoke('fs:writeFile', filePath, content),
  saveDocument: (filePath: string, text: string, expected: string | null) =>
    ipcRenderer.invoke('fs:saveDocument', filePath, text, expected),
  createFile: (filePath: string) => ipcRenderer.invoke('fs:createFile', filePath),
  createDirectory: (dirPath: string) => ipcRenderer.invoke('fs:createDirectory', dirPath),
  deleteItem: (itemPath: string) => ipcRenderer.invoke('fs:deleteItem', itemPath),
  renameItem: (oldPath: string, newPath: string) => ipcRenderer.invoke('fs:renameItem', oldPath, newPath),
  // Workspace watcher
  watchWorkspace: (dirPath: string) => ipcRenderer.invoke('fs:watch', dirPath),
  unwatchWorkspace: () => ipcRenderer.invoke('fs:unwatch'),
  onFsChanged: (callback: (event: FsChangeEvent) => void) => {
    const handler = (_event: unknown, payload: FsChangeEvent) => {
      try {
        callback(payload);
      } catch (err) {
        console.error('[forge] onFsChanged callback error:', err);
      }
    };
    fsChangedHandlers.set(callback, handler);
    allFsChangedHandlers.add(handler);
    ipcRenderer.on('fs:changed', handler);
  },
  offFsChanged: (callback?: (event: FsChangeEvent) => void) => {
    if (callback) {
      const handler = fsChangedHandlers.get(callback);
      if (handler) {
        ipcRenderer.removeListener('fs:changed', handler);
        fsChangedHandlers.delete(callback);
        allFsChangedHandlers.delete(handler);
      }
    } else {
      // Remove every handler we know about.
      for (const handler of allFsChangedHandlers) {
        ipcRenderer.removeListener('fs:changed', handler);
      }
      allFsChangedHandlers.clear();
    }
  },
  onWorkspaceRestore: (callback: (workspacePath: string) => void) => workspaceRestore.subscribe(callback),
  // Window Controls
  newWindow: () => ipcRenderer.send('window:new'),
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  // Native edit commands
  edit: {
    undo: () => ipcRenderer.send('edit:undo'),
    redo: () => ipcRenderer.send('edit:redo'),
    cut: () => ipcRenderer.send('edit:cut'),
    copy: () => ipcRenderer.send('edit:copy'),
    paste: () => ipcRenderer.send('edit:paste'),
    selectAll: () => ipcRenderer.send('edit:selectAll'),
  },
  // Terminal
  terminalCreate: (opts: { cwd?: string; cols?: number; rows?: number }) =>
    ipcRenderer.invoke('terminal:create', opts),
  terminalOnSession: accept => {
    const handler = (_e: unknown, event: import('./extensions/domain/terminals').TerminalPresentation) => accept(event);
    ipcRenderer.on('terminal:session', handler);
    return { dispose: () => { ipcRenderer.removeListener('terminal:session', handler); } };
  },
  terminalReady: id => ipcRenderer.send('terminal:ready', id),
  terminalActive: id => ipcRenderer.send('terminal:active', id),
  terminalWrite: (id: string, data: string) =>
    ipcRenderer.send('terminal:write', id, data),
  terminalResize: (id: string, cols: number, rows: number) =>
    ipcRenderer.send('terminal:resize', id, cols, rows),
  terminalKill: (id: string) =>
    ipcRenderer.send('terminal:kill', id),
  terminalSendCommand: (id: string, command: string) =>
    ipcRenderer.send('terminal:sendCommand', id, command),
  // Clipboard
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  revealInFolder: (targetPath: string) => ipcRenderer.invoke('shell:revealInFolder', targetPath),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  github: {
    getAuth: () => ipcRenderer.invoke('github:getAuth'),
    setClientId: (clientId: string) => ipcRenderer.invoke('github:setClientId', clientId),
    startDeviceFlow: () => ipcRenderer.invoke('github:startDeviceFlow'),
    waitForToken: () => ipcRenderer.invoke('github:waitForToken'),
    cancelDeviceFlow: () => ipcRenderer.invoke('github:cancelDeviceFlow'),
    logout: () => ipcRenderer.invoke('github:logout'),
  },
  // ── Live Server ───────────────────────────────────────────────────
  liveServer: {
    start: (htmlPath: string) => ipcRenderer.invoke('liveServer:start', htmlPath),
    stop: () => ipcRenderer.invoke('liveServer:stop'),
    status: () => ipcRenderer.invoke('liveServer:status'),
    onStatusChange: (
      callback: (payload: {
        active: boolean;
        port: number | null;
        root: string | null;
        htmlFile: string | null;
        url: string | null;
      }) => void,
    ) => {
      const channel = 'liveServer:status';
      const handler = (
        _event: unknown,
        payload: {
          active: boolean;
          port: number | null;
          root: string | null;
          htmlFile: string | null;
          url: string | null;
        },
      ) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] liveServer.onStatusChange callback error:', err);
        }
      };
      ipcRenderer.on(channel, handler);
      return { dispose: () => ipcRenderer.removeListener(channel, handler) };
    },
  },
  terminalOnData: (id: string, callback: (data: string) => void) => {
    const channel = `terminal:data:${id}`;
    const handler = (_event: unknown, data: string) => callback(data);
    ipcRenderer.on(channel, handler);
    return { dispose: () => ipcRenderer.removeListener(channel, handler) };
  },
  terminalOnExit: (id: string, callback: (code: number) => void) => {
    const channel = `terminal:exit:${id}`;
    const handler = (_event: unknown, code: number) => callback(code);
    ipcRenderer.on(channel, handler);
    return { dispose: () => ipcRenderer.removeListener(channel, handler) };
  },
  // LSP — the main process owns the language server process; we just shuttle
  // messages back and forth.
  lsp: {
    start: (workspacePath: string) => ipcRenderer.invoke('lsp:start', workspacePath),
    stop: () => ipcRenderer.invoke('lsp:stop'),
    request: (method: string, params: unknown) =>
      ipcRenderer.invoke('lsp:request', method, params),
    notification: (method: string, params: unknown) =>
      ipcRenderer.send('lsp:notification', method, params),
    onDiagnostics: callback => {
      const channel = 'lsp:notification';
      const handler = (
        _event: unknown,
        payload: unknown
      ) => {
        if (isLspObject(payload) && payload.method === 'textDocument/publishDiagnostics') {
          try {
            const params = readDiagnostics(payload.params);
            if (params) callback(params);
          } catch (err) {
            console.error('[forge] lsp.onDiagnostics callback error:', err);
          }
        }
      };
      ipcRenderer.on(channel, handler);
      return { dispose: () => ipcRenderer.removeListener(channel, handler) };
    },
    onNotification: (callback: (method: string, params: unknown) => void) => {
      const channel = 'lsp:notification';
      const handler = (
        _event: unknown,
        payload: unknown
      ) => {
        if (!isLspObject(payload) || typeof payload.method !== 'string') return;
        try {
          callback(payload.method, payload.params);
        } catch (err) {
          console.error('[forge] lsp.onNotification callback error:', err);
        }
      };
      ipcRenderer.on(channel, handler);
      return { dispose: () => ipcRenderer.removeListener(channel, handler) };
    },
  },
  // ── AI / Agent ────────────────────────────────────────────────────
  ai: {
    listProviders: () => ipcRenderer.invoke('ai:listProviders'),
    getConfig: () => ipcRenderer.invoke('ai:getConfig'),
    setApiKey: (provider: string, apiKey: string) =>
      ipcRenderer.invoke('ai:setApiKey', provider, apiKey),
    removeApiKey: (provider: string) =>
      ipcRenderer.invoke('ai:removeApiKey', provider),
    setActive: (provider: string, model: string) =>
      ipcRenderer.invoke('ai:setActive', provider, model),
    listModels: (provider: string) =>
      ipcRenderer.invoke('ai:listModels', provider),
    chatStream: (args: {
      streamId: string;
      provider: string;
      model: string;
      messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
    }) => ipcRenderer.invoke('ai:chatStream', args),
    abortStream: (streamId: string) =>
      ipcRenderer.invoke('ai:abortStream', streamId),
    onStream: (
      streamId: string,
      callback: (event: AiStreamEvent['event'], data: AiStreamEvent['data']) => void,
    ) => {
      const channel = `ai:stream:${streamId}`;
      const handler = (
        _event: unknown,
        payload: unknown,
      ) => {
        if (!isAiStreamEvent(payload)) return;
        try {
          callback(payload.event, payload.data);
        } catch (err) {
          console.error('[forge] ai.onStream callback error:', err);
        }
      };
      ipcRenderer.on(channel, handler);
      return { dispose: () => ipcRenderer.removeListener(channel, handler) };
    },
  },
  // ── Git (Source Control) ──────────────────────────────────────────
  git: {
    status: (workspacePath: string) => ipcRenderer.invoke('git:status', workspacePath),
    stage: (workspacePath: string, relPaths: string[]) =>
      ipcRenderer.invoke('git:stage', workspacePath, relPaths),
    unstage: (workspacePath: string, relPaths: string[]) =>
      ipcRenderer.invoke('git:unstage', workspacePath, relPaths),
    commit: (workspacePath: string, message: string) =>
      ipcRenderer.invoke('git:commit', workspacePath, message),
    push: (workspacePath: string) => ipcRenderer.invoke('git:push', workspacePath),
    pull: (workspacePath: string) => ipcRenderer.invoke('git:pull', workspacePath),
    branches: (workspacePath: string) => ipcRenderer.invoke('git:branches', workspacePath),
    checkoutBranch: (workspacePath: string, branchName: string) =>
      ipcRenderer.invoke('git:checkoutBranch', workspacePath, branchName),
    createBranch: (workspacePath: string, branchName: string) =>
      ipcRenderer.invoke('git:createBranch', workspacePath, branchName),
    diffSummary: (workspacePath: string) => ipcRenderer.invoke('git:diffSummary', workspacePath),
    discard: (workspacePath: string, relPaths: string[]) =>
      ipcRenderer.invoke('git:discard', workspacePath, relPaths),
    diff: (workspacePath: string, relPath: string, staged?: boolean) =>
      ipcRenderer.invoke('git:diff', workspacePath, relPath, staged),
    fileVersions: (workspacePath: string, relPath: string, staged?: boolean) =>
      ipcRenderer.invoke('git:fileVersions', workspacePath, relPath, staged),
    commitFileVersions: (workspacePath: string, relPath: string, commitHash: string) =>
      ipcRenderer.invoke('git:commitFileVersions', workspacePath, relPath, commitHash),
    log: (workspacePath: string, relPath?: string, limit?: number) =>
      ipcRenderer.invoke('git:log', workspacePath, relPath, limit),
  },
  // ── Extensions (VSIX) ─────────────────────────────────────────────
  profiles: {
    snapshot: () => ipcRenderer.invoke('profiles:list'),
    create: name => ipcRenderer.invoke('profiles:create', name),
    open: id => ipcRenderer.invoke('profiles:open', id),
  },
  ext: {
    tasks: {
      ...extensionFeed<import('./extensions/domain/tasks').TaskSnapshot>('ext:tasks'),
      request: query => ipcRenderer.invoke('ext:tasks:request', query),
    },
    tests: {
      ...extensionFeed<import('./extensions/domain/testing').TestSnapshot>('ext:tests'),
      request: query => ipcRenderer.invoke('ext:tests:request', query),
    },
    debug: {
      ...extensionFeed<import('./extensions/domain/debug').DebugSnapshot>('ext:debug'),
      request: query => ipcRenderer.invoke('ext:debug:request', query),
    },
    webviews: {
      ...extensionFeed<import('./extensions/domain/webviews').WebSnapshot>('ext:webviews'),
      choices: file => ipcRenderer.invoke('ext:webviews:choices', file),
      open: (owner, selection) => ipcRenderer.invoke('ext:webviews:open', owner, selection),
      onShortcut: callback => {
        const listener = (_e: Electron.IpcRendererEvent, key: number, action: import('./extensions/domain/webviews').WebSignal) => callback(key, action);
        ipcRenderer.on('ext:webviews:shortcut', listener);
        return { dispose: () => ipcRenderer.removeListener('ext:webviews:shortcut', listener) };
      },
      resolve: (owner, type) => ipcRenderer.invoke('ext:webviews:resolve', owner, type),
      request: query => ipcRenderer.invoke('ext:webviews:request', query),
    },
    notebooks: {
      ...extensionFeed<import('./extensions/domain/notebook-protocol').NotebookSnapshot>('ext:notebooks'),
      choices: file => ipcRenderer.invoke('ext:notebooks:choices', file),
      layout: query => ipcRenderer.invoke('ext:notebooks:layout', query),
      onShortcut: callback => {
        const listener = (_e: Electron.IpcRendererEvent, key: number, action: import('./extensions/domain/webviews').WebSignal) => callback(key, action);
        ipcRenderer.on('ext:notebooks:shortcut', listener);
        return { dispose: () => ipcRenderer.removeListener('ext:notebooks:shortcut', listener) };
      },
      open: query => ipcRenderer.invoke('ext:notebooks:open', query),
      request: query => ipcRenderer.invoke('ext:notebooks:request', query),
    },
    jsonSchemas: () => ipcRenderer.invoke('ext:jsonSchemas'),
    health: {
      ...extensionFeed<import('./extensions/domain/extension-health').HealthSnapshot>('ext:health'),
      resources: () => ipcRenderer.invoke('ext:health:resources'),
      clear: () => ipcRenderer.invoke('ext:health:clear'),
      save: id => ipcRenderer.invoke('ext:health:save', id),
    },
    updates: {
      ...extensionFeed<import('./extensions/domain/extension-updates').UpdateSnapshot>('ext:updates'),
      request: query => ipcRenderer.invoke('ext:updates:request', query),
    },
    mounts: {
      ...extensionFeed<import('./extensions/domain/virtual-files').MountSnapshot>('ext:mounts'),
      request: query => ipcRenderer.invoke('ext:mounts:request', query),
      saveCopy: content => ipcRenderer.invoke('ext:mounts:saveCopy', content),
    },
    auth: {
      ...extensionFeed<import('./extensions/domain/authentication').AuthSnapshot>('ext:auth'),
      request: query => ipcRenderer.invoke('ext:auth:request', query),
    },
    scm: {
      ...extensionFeed<import('./extensions/domain/scm').ScmSnapshot>('ext:scm'),
      request: query => ipcRenderer.invoke('ext:scm:request', query),
    },
    trees: {
      ...extensionFeed<import('./extensions/domain/trees').TreeSnapshot>('ext:trees'),
      request: query => ipcRenderer.invoke('ext:trees:request', query),
      onReveal: listener => {
        const handler = (_e: unknown, request: import('./extensions/domain/trees').RevealRequest) => listener(request);
        ipcRenderer.on('ext:editor:revealTree', handler);
        return { dispose: () => { ipcRenderer.removeListener('ext:editor:revealTree', handler); } };
      },
      respond: (id, ok) => ipcRenderer.send('ext:editor:treeShown', id, ok),
    },
    providers: {
      ...extensionFeed<import('./extensions/domain/providers').ProviderSnapshot>('ext:providers'),
      activateSymbols: () => ipcRenderer.invoke('ext:providers:activateSymbols'),
      provide: query => ipcRenderer.invoke('ext:providers:provide', query),
      invoke: query => ipcRenderer.invoke('ext:providers:invoke', query),
      reveal: query => ipcRenderer.invoke('ext:providers:reveal', query),
      cancel: id => ipcRenderer.send('ext:providers:cancel', id),
      languages: ids => ipcRenderer.send('ext:providers:languages', ids),
    },
    decorations: extensionFeed<import('./extensions/domain/decorations').DecorationSnapshot>('ext:decorations'),
    diagnostics: extensionFeed<import('./extensions/domain/diagnostics').DiagnosticsSnapshot>('ext:diagnostics'),
    ui: {
      ...extensionFeed<import('./extensions/domain/workbench-ui').UiState>('ext:ui'),
      act: action => ipcRenderer.invoke('ext:ui:act', action),
    },
    onHostMessageClosed: fn => {
      const handler = (_: Electron.IpcRendererEvent, id: number) => fn(id);
      ipcRenderer.on('ext:host:message:closed', handler);
      return { dispose: () => { ipcRenderer.removeListener('ext:host:message:closed', handler); } };
    },
    installVsix: () => ipcRenderer.invoke('ext:installVsix'),
    versions: (id: string) => ipcRenderer.invoke('ext:versions', id),
    installFromOpenVsx: (extensionId: string, choice?: CatalogChoice) =>
      ipcRenderer.invoke('ext:installFromOpenVsx', extensionId, choice),
    recommendations: workspace => ipcRenderer.invoke('ext:recommendations', workspace),
    searchOpenVsx: (query: string, size?: number, offset?: number) =>
      ipcRenderer.invoke('ext:searchOpenVsx', query, size, offset),
    detail: (extensionId: string, version?: string) => ipcRenderer.invoke('ext:detail', extensionId, version),
    list: () => ipcRenderer.invoke('ext:list'),
    uninstall: (id: string) => ipcRenderer.invoke('ext:uninstall', id),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('ext:setEnabled', id, enabled),
    checkUpdates: () => ipcRenderer.invoke('ext:checkUpdates'),
    rollback: (id: string) => ipcRenderer.invoke('ext:rollback', id),
    listConfiguration: () => ipcRenderer.invoke('ext:config:list'),
    setConfigurationValue: (key: string, value: unknown, scope?: 'user' | 'workspace', language?: string) =>
      ipcRenderer.invoke('ext:config:set', key, value, scope, language),
    onConfigurationChanged: (callback: (key: string) => void) => {
      const handler = (_event: unknown, payload: { key?: string }) => {
        try {
          callback(typeof payload?.key === 'string' ? payload.key : '*');
        } catch (err) {
          console.error('[forge] onConfigurationChanged callback error:', err);
        }
      };
      ipcRenderer.on('ext:config:changed', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:config:changed', handler),
      };
    },
    hostState: () => ipcRenderer.invoke('ext:host:state'),
    restartHost: () => ipcRenderer.invoke('ext:host:restart'),
    onInventoryChanged: callback => {
      const handler = () => callback();
      ipcRenderer.on('ext:inventory:changed', handler);
      return { dispose: () => { ipcRenderer.removeListener('ext:inventory:changed', handler); } };
    },
    onHostEvent: (callback: (event: ExtensionHostEventPayload) => void) => {
      const handler = (_event: unknown, payload: ExtensionHostEventPayload) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] onHostEvent callback error:', err);
        }
      };
      ipcRenderer.on('ext:host:event', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:host:event', handler),
      };
    },
    hostCommands: () => ipcRenderer.invoke('ext:host:commands'),
    onHostCommandsChanged: (callback: (commands: ExtensionCommandRegistration[]) => void) => {
      const handler = (_event: unknown, payload: ExtensionCommandRegistration[]) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] onHostCommandsChanged callback error:', err);
        }
      };
      ipcRenderer.on('ext:host:commands', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:host:commands', handler),
      };
    },
    executeCommand: (command: string, args: unknown[] = []) =>
      ipcRenderer.invoke('ext:command:execute', command, args),
    activationReport: () => ipcRenderer.invoke('ext:host:activation'),
    onActivationChanged: (callback: (report: ExtensionActivationReport) => void) => {
      const handler = (_event: unknown, payload: ExtensionActivationReport) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] onActivationChanged callback error:', err);
        }
      };
      ipcRenderer.on('ext:host:activation', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:host:activation', handler),
      };
    },
    // Fire-and-forget: `send`, not `invoke`. Opening a file must not wait
    // on an extension activating, nor fail when one does.
    notifyLanguage: (language: string) => ipcRenderer.send('ext:activate:language', language),
    prepareSave: (uri, version, reason) => ipcRenderer.invoke('ext:documents:prepareSave', uri, version, reason),
    syncDocument: (event: DocumentSyncPayload) => ipcRenderer.send('ext:documents:sync', event),
    onEditorCommand: callback => {
      const handle = (_: unknown, payload: import('./extensions/domain/editor-commands').EditorCommandRequest) => callback(payload);
      ipcRenderer.on('ext:editor:command', handle);
      return { dispose: () => ipcRenderer.removeListener('ext:editor:command', handle) };
    },
    respondEditorCommand: (id, ok) => ipcRenderer.send('ext:editor:commandDone', id, ok),
    syncEditors: (payload: EditorSyncPayload) => ipcRenderer.send('ext:editors:sync', payload),
    onShowDocument: (callback: (request: EditorShowRequest) => void) => {
      const handler = (_event: unknown, payload: EditorShowRequest) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] onShowDocument callback error:', err);
        }
      };
      ipcRenderer.on('ext:editor:show', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:editor:show', handler),
      };
    },
    respondShowDocument: (id: number, shown: boolean) =>
      ipcRenderer.send('ext:editor:shown', id, shown),
    onApplyEdits: (callback: (request: EditorApplyEditsRequest) => void) => {
      const handler = (_event: unknown, payload: EditorApplyEditsRequest) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] onApplyEdits callback error:', err);
        }
      };
      ipcRenderer.on('ext:editor:applyEdits', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:editor:applyEdits', handler),
      };
    },
    onCloseDocument: fn => {
      const handler = (_event: unknown, request: { id: number; uri: string; expected: string }) => fn(request);
      ipcRenderer.on('ext:editor:close', handler);
      return { dispose: () => { ipcRenderer.removeListener('ext:editor:close', handler); } };
    },
    respondCloseDocument: (id, closed) => ipcRenderer.send('ext:editor:closed', id, closed),
    onSaveDocument: fn => {
      const handler = (_event: unknown, request: { id: number; uri: string; expected: string }) => fn(request);
      ipcRenderer.on('ext:editor:save', handler);
      return { dispose: () => { ipcRenderer.removeListener('ext:editor:save', handler); } };
    },
    respondSaveDocument: (id, saved) => ipcRenderer.send('ext:editor:saved', id, saved),
    respondApplyEdits: (id: number, applied: boolean) =>
      ipcRenderer.send('ext:editor:editsApplied', id, applied),
    onHostMessage: (callback: (message: ExtensionHostMessage) => void) => {
      const handler = (_event: unknown, payload: ExtensionHostMessage) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] onHostMessage callback error:', err);
        }
      };
      ipcRenderer.on('ext:host:message', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:host:message', handler),
      };
    },
    respondHostMessage: (id: number, selection: string | null) =>
      ipcRenderer.send('ext:host:message:respond', id, selection),
    safeModeStatus: () => ipcRenderer.invoke('ext:safe-mode:status'),
    setSafeMode: (enabled: boolean, reason?: string) =>
      ipcRenderer.invoke('ext:safe-mode:set', enabled, reason),
    onSafeModeChanged: (callback: (status: SafeModeStatus) => void) => {
      const handler = (_event: unknown, payload: SafeModeStatus) => {
        try {
          callback(payload);
        } catch (err) {
          console.error('[forge] onSafeModeChanged callback error:', err);
        }
      };
      ipcRenderer.on('ext:safe-mode:changed', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:safe-mode:changed', handler),
      };
    },
    trustStatus: () => ipcRenderer.invoke('ext:trust:status'),
    sshProfile: request => ipcRenderer.invoke('ext:ssh:profile', request),
    setSshPermission: (workspace, id, version, allow) =>
      ipcRenderer.invoke('ext:ssh:permission', workspace, id, version, allow),
    grantWorkspaceTrust: workspace => ipcRenderer.invoke('ext:trust:grant', workspace),
    revokeWorkspaceTrust: () => ipcRenderer.invoke('ext:trust:revoke'),
    onTrustChanged: (callback: (status: WorkspaceTrustStatus) => void) => {
      const handler = (_event: unknown, status: WorkspaceTrustStatus) => {
        try {
          callback(status);
        } catch (err) {
          console.error('[forge] onTrustChanged callback error:', err);
        }
      };
      ipcRenderer.on('ext:trust:changed', handler);
      return {
        dispose: () => ipcRenderer.removeListener('ext:trust:changed', handler),
      };
    },
    setActiveTheme: (themeId: string | null) =>
      ipcRenderer.invoke('ext:setActiveTheme', themeId),
    setProductIconTheme: id => ipcRenderer.invoke('ext:setProductIconTheme', id),
    setActiveIconTheme: (iconThemeId: string | null) =>
      ipcRenderer.invoke('ext:setActiveIconTheme', iconThemeId),
  },
  // ── Claude Code IDE bridge ────────────────────────────────────────
  claudeIde: {
    updateEditorState: (state: ClaudeIdeEditorState) =>
      ipcRenderer.send('claude:editorStateChanged', state),
    updateSelection: (selection: ClaudeIdeSelection | null) =>
      ipcRenderer.send('claude:selectionChanged', selection),
    status: () => ipcRenderer.invoke('claude:status'),
    onCommand: (
      callback: (command: ClaudeCommand, args: ClaudeArgs) => Promise<ClaudeReply> | ClaudeReply,
    ) => {
      const channel = 'claude:renderer-request';
      const handler = async (
        _event: unknown,
        payload: unknown,
      ) => {
        if (!isClaudeRequest(payload)) {
          if (isLspObject(payload) && Number.isSafeInteger(payload.id)) {
            ipcRenderer.send('claude:renderer-response', { id: payload.id, ok: false, error: 'Invalid IDE request' });
          }
          return;
        }
        try {
          const result = await callback(payload.command, payload.args);
          ipcRenderer.send('claude:renderer-response', {
            id: payload.id,
            ok: true,
            result,
          });
        } catch (err) {
          ipcRenderer.send('claude:renderer-response', {
            id: payload.id,
            ok: false,
            error: (err as Error)?.message || String(err),
          });
        }
      };
      ipcRenderer.on(channel, handler);
      return { dispose: () => ipcRenderer.removeListener(channel, handler) };
    },
  },
  // ── Forge per-project metadata (.forge/) ──────────────────────────
  forge: {
    readHistory: (workspacePath: string) =>
      ipcRenderer.invoke('forge:readHistory', workspacePath),
    writeHistory: (workspacePath: string, messages: AIMessage[]) =>
      ipcRenderer.invoke('forge:writeHistory', workspacePath, messages),
    ensureForgeDir: (workspacePath: string) =>
      ipcRenderer.invoke('forge:ensureForgeDir', workspacePath),
    hasHistory: (workspacePath: string) =>
      ipcRenderer.invoke('forge:hasHistory', workspacePath),
  },
  agent: {
    leerArchivo: (workspacePath: string, ruta: string) =>
      ipcRenderer.invoke('agent:leerArchivo', workspacePath, ruta),
    previewFile: (workspace, ruta) => ipcRenderer.invoke('agent:previewFile', workspace, ruta),
    escribirArchivo: (workspace, ruta, contenido, expected) =>
      ipcRenderer.invoke('agent:escribirArchivo', workspace, ruta, contenido, expected),
    listarCarpeta: (workspacePath: string, ruta: string) =>
      ipcRenderer.invoke('agent:listarCarpeta', workspacePath, ruta),
    buscarEnProyecto: (workspacePath: string, texto: string) =>
      ipcRenderer.invoke('agent:buscarEnProyecto', workspacePath, texto),
    reemplazarEnProyecto: (
      workspacePath: string,
      search: string,
      replace: string,
      options?: { previewOnly?: boolean },
    ) => ipcRenderer.invoke('agent:reemplazarEnProyecto', workspacePath, search, replace, options),
    initContext: (workspacePath: string) =>
      ipcRenderer.invoke('agent:initContext', workspacePath),
    snapshotFolder: (workspacePath: string, folderPath: string) =>
      ipcRenderer.invoke('agent:snapshotFolder', workspacePath, folderPath),
    fileExists: (workspacePath: string, ruta: string) =>
      ipcRenderer.invoke('agent:fileExists', workspacePath, ruta),
    readFileSafe: (workspacePath: string, ruta: string) =>
      ipcRenderer.invoke('agent:readFileSafe', workspacePath, ruta),
  },
} satisfies ElectronAPI);
