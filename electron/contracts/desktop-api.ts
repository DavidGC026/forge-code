import type { ExtensionApi } from './extension-api';
import type { LspPublishDiagnosticsParams } from './lsp';
import type {
  TreeNode, TerminalDisposable, FsChangeEvent, ProviderId, ProviderInfo, ChatRole, AIMessage,
  GitFileVersions, ReplacePreviewResult, GitStatusPayload, GitLogEntry, GitBranchEntry,
  ClaudeIdeSelection, ClaudeIdeEditorState, ClaudeCommand, ClaudeArgs, ClaudeReply, AiStreamEvent,
} from './workbench';

export interface ElectronAPI {
  profiles: import('../profiles/protocol').ProfilesApi;
  // Dialog
  openFolder: () => Promise<string | null>;
  // Remote SSH workspace
  remote: {
    connect: (args: { target: string; path: string }) => Promise<string>;
    browse: (args: { target: string; path: string }) => Promise<{
      path: string;
      parent: string | null;
      directories: { name: string; path: string }[];
    }>;
  };
  // File System
  readDirectory: (dirPath: string) => Promise<TreeNode[]>;
  readFile: (filePath: string) => Promise<string>;
  /** Reads the file as binary and returns a `data:<mime>;base64,...` URL
   *  suitable for embedding in <img src=...>. Used by the image viewer. */
  readImageDataUrl: (filePath: string) => Promise<{ dataUrl: string; size: number }>;
  writeFile: (filePath: string, content: string) => Promise<boolean>;
  saveDocument: (filePath: string, text: string, expected: string | null) =>
    Promise<{ saved: true } | { saved: false; disk: string | null }>;
  createFile: (filePath: string) => Promise<boolean>;
  createDirectory: (dirPath: string) => Promise<boolean>;
  deleteItem: (itemPath: string) => Promise<boolean>;
  renameItem: (oldPath: string, newPath: string) => Promise<boolean>;
  // Workspace watcher
  watchWorkspace: (dirPath: string) => Promise<boolean>;
  unwatchWorkspace: () => Promise<boolean>;
  onFsChanged: (callback: (event: FsChangeEvent) => void) => void;
  offFsChanged: (callback?: (event: FsChangeEvent) => void) => void;
  onWorkspaceRestore: (callback: (workspacePath: string) => void) => TerminalDisposable;
  // Window controls
  newWindow: () => void;
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  // Native edit commands
  edit: {
    undo: () => void;
    redo: () => void;
    cut: () => void;
    copy: () => void;
    paste: () => void;
    selectAll: () => void;
  };
  // Terminal
  terminalCreate: (opts: { cwd?: string; cols?: number; rows?: number }) => Promise<{ id: string }>;
  terminalOnSession: (accept: (event: import('../extensions/domain/terminals').TerminalPresentation) => void) => { dispose(): void };
  terminalReady: (id: string) => void;
  terminalActive: (id?: string) => void;
  terminalWrite: (id: string, data: string) => void;
  terminalResize: (id: string, cols: number, rows: number) => void;
  terminalKill: (id: string) => void;
  /** Send a command string to the active pty (newline-terminated by caller). */
  terminalSendCommand: (id: string, command: string) => void;
  terminalOnData: (id: string, callback: (data: string) => void) => TerminalDisposable;
  terminalOnExit: (id: string, callback: (code: number) => void) => TerminalDisposable;
  // Clipboard
  readClipboard: () => Promise<string>;
  /** Reveal a file/folder in the OS file manager. */
  revealInFolder: (targetPath: string) => Promise<boolean>;
  /** Open an https:// URL in the default browser. */
  openExternal: (url: string) => Promise<boolean>;
  /** GitHub OAuth device flow — sign in so HTTPS push/pull work like VS Code. */
  github: {
    getAuth: () => Promise<{ authenticated: boolean; login: string | null; clientId: string | null }>;
    setClientId: (clientId: string) => Promise<boolean>;
    startDeviceFlow: () => Promise<{ userCode: string; verificationUri: string; expiresIn: number }>;
    /** Resolves when the user authorizes on github.com (token saved in main). */
    waitForToken: () => Promise<{ login: string }>;
    cancelDeviceFlow: () => Promise<boolean>;
    logout: () => Promise<boolean>;
  };
  // ── Live Server (built-in HTTP server, port 5500) ───────────────────
  liveServer: {
    /** Starts a static HTTP server rooted at the directory of the given
     *  HTML file. If a server is already running it is stopped first. */
    start: (htmlPath: string) => Promise<{
      active: boolean;
      port: number | null;
      root: string | null;
      htmlFile: string | null;
      url: string | null;
    }>;
    /** Stops the live server (no-op if not running). */
    stop: () => Promise<boolean>;
    /** Returns the current live-server status. */
    status: () => Promise<{
      active: boolean;
      port: number | null;
      root: string | null;
      htmlFile: string | null;
      url: string | null;
    }>;
    /** Subscribe to live-server status-change events emitted by main. */
    onStatusChange: (
      callback: (payload: {
        active: boolean;
        port: number | null;
        root: string | null;
        htmlFile: string | null;
        url: string | null;
      }) => void,
    ) => TerminalDisposable;
  };
  // ── LSP (typescript-language-server) ────────────────────────────────
  // The renderer doesn't speak directly to the language server; the main
  // process owns the child process and bridges JSON-RPC over IPC.
  lsp: {
    /** Spawn the language server for the given workspace, send `initialize`
     *  and `initialized`. Calling this for a different path tears down the
     *  previous server first. */
    start: (workspacePath: string) => Promise<boolean>;
    /** Gracefully shut down the language server. */
    stop: () => Promise<boolean>;
    /** Send a JSON-RPC request and resolve with the server's response. */
    request: (method: string, params: unknown) => Promise<unknown>;
    /** Send a JSON-RPC notification (fire-and-forget). */
    notification: (method: string, params: unknown) => void;
    /** Subscribe to `textDocument/publishDiagnostics` notifications. */
    onDiagnostics: (callback: (params: LspPublishDiagnosticsParams) => void) => TerminalDisposable;
    /** Subscribe to all other LSP notifications (raw method + params). */
    onNotification: (callback: (method: string, params: unknown) => void) => TerminalDisposable;
  };
  // ── AI / Agent ──────────────────────────────────────────────────────
  ai: {
    listProviders: () => Promise<ProviderInfo[]>;
    getConfig: () => Promise<{
      configuredProviders: ProviderId[];
      activeProvider: ProviderId | null;
      activeModel: string | null;
    }>;
    setApiKey: (provider: ProviderId, apiKey: string) => Promise<boolean>;
    removeApiKey: (provider: ProviderId) => Promise<boolean>;
    setActive: (provider: ProviderId, model: string) => Promise<boolean>;
    listModels: (provider: ProviderId) => Promise<string[]>;
    chatStream: (args: {
      streamId: string;
      provider: ProviderId;
      model: string;
      messages: ChatRole[];
    }) => Promise<boolean>;
    abortStream: (streamId: string) => Promise<boolean>;
    onStream: (
      streamId: string,
      callback: (event: AiStreamEvent['event'], data: AiStreamEvent['data']) => void,
    ) => TerminalDisposable;
  };
  // ── Git (Source Control) ────────────────────────────────────────────
  git: {
    status: (workspacePath: string) => Promise<GitStatusPayload>;
    stage: (workspacePath: string, relPaths: string[]) => Promise<boolean>;
    unstage: (workspacePath: string, relPaths: string[]) => Promise<boolean>;
    /** Commits staged changes. Resolves with git's stdout summary. */
    commit: (workspacePath: string, message: string) => Promise<string>;
    /** Push; publishes the branch (`-u`) when it has no upstream yet. */
    push: (workspacePath: string) => Promise<string>;
    /** Pull --ff-only from the upstream. */
    pull: (workspacePath: string) => Promise<string>;
    branches: (workspacePath: string) => Promise<GitBranchEntry[]>;
    checkoutBranch: (workspacePath: string, branchName: string) => Promise<string>;
    createBranch: (workspacePath: string, branchName: string) => Promise<string>;
    /** Diff of pending changes (staged first, else working tree) as LLM input. */
    diffSummary: (workspacePath: string) => Promise<{ staged: boolean; text: string }>;
    /** Discard local changes (restore from HEAD / remove untracked). */
    discard: (workspacePath: string, relPaths: string[]) => Promise<boolean>;
    diff: (workspacePath: string, relPath: string, staged?: boolean) => Promise<string>;
    fileVersions: (
      workspacePath: string,
      relPath: string,
      staged?: boolean,
    ) => Promise<GitFileVersions>;
    commitFileVersions: (
      workspacePath: string,
      relPath: string,
      commitHash: string,
    ) => Promise<GitFileVersions>;
    log: (workspacePath: string, relPath?: string, limit?: number) => Promise<GitLogEntry[]>;
  };
  ext: ExtensionApi;
  // ── Claude Code IDE bridge ─────────────────────────────────────────
  claudeIde: {
    updateEditorState: (state: ClaudeIdeEditorState) => void;
    updateSelection: (selection: ClaudeIdeSelection | null) => void;
    status: () => Promise<Record<string, string>>;
    onCommand: (
      callback: (command: ClaudeCommand, args: ClaudeArgs) => Promise<ClaudeReply> | ClaudeReply,
    ) => TerminalDisposable;
  };
  // ── Forge per-project metadata (.forge/) ────────────────────────────
  forge: {
    /** Returns the parsed history.json messages or `null` if it doesn't
     *  exist (i.e. /init has not been run in this workspace). */
    readHistory: (workspacePath: string) => Promise<AIMessage[] | null>;
    /** Atomically writes `.forge/history.json`. */
    writeHistory: (workspacePath: string, messages: AIMessage[]) => Promise<boolean>;
    /** Creates `.forge/` and an empty `history.json` if absent. */
    ensureForgeDir: (workspacePath: string) => Promise<boolean>;
    /** Whether `.forge/history.json` already exists. */
    hasHistory: (workspacePath: string) => Promise<boolean>;
  };
  agent: {
    leerArchivo: (workspacePath: string, ruta: string) => Promise<{
      path: string;
      content: string;
      bytes: number;
    }>;
    previewFile: (workspacePath: string, ruta: string) => Promise<{path: string; before: string | null}>;
    escribirArchivo: (
      workspacePath: string,
      ruta: string,
      contenido: string,
      expected: string | null,
    ) => Promise<{ path: string; existed: boolean; bytes: number }>;
    listarCarpeta: (workspacePath: string, ruta: string) => Promise<{
      path: string;
      entries: { name: string; type: 'file' | 'directory' }[];
    }>;
    buscarEnProyecto: (workspacePath: string, texto: string) => Promise<{
      query: string;
      matches: { path: string; line: number; preview: string }[];
      truncated: boolean;
    }>;
    reemplazarEnProyecto: (
      workspacePath: string,
      search: string,
      replace: string,
      options?: { previewOnly?: boolean },
    ) => Promise<ReplacePreviewResult>;
    initContext: (workspacePath: string) => Promise<{
      tree: string;
      manifestFiles: { path: string; relPath: string; content: string }[];
    }>;
    snapshotFolder: (
      workspacePath: string,
      folderPath: string,
    ) => Promise<{ path: string; relPath: string; content: string }[]>;
    fileExists: (workspacePath: string, ruta: string) => Promise<boolean>;
    readFileSafe: (workspacePath: string, ruta: string) => Promise<string | null>;
  };
}
