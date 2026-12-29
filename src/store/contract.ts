import type { StateCreator } from 'zustand';
import type {
  TreeNode, Tab, CursorPosition, AIMessage, LiveWrite, PendingDiff,
  ProviderId, InstalledExtension, MarketplaceExtension, Problem,
} from '../types';
import type { LayoutSlice } from './slices/layoutSlice';
import type { TerminalSlice } from './slices/terminalSlice';
import type { GitSlice } from './slices/gitSlice';
import type { RemoteSlice } from './slices/remoteSlice';
import type { UpdateSlice } from './slices/updateSlice';
import type { MarketplaceSlice } from './slices/marketplaceSlice';
import type { ExtensionSlice } from './slices/extensionSlice';

export type SelectedNodeKind = 'file' | 'directory';

export interface SelectedNode {
  path: string;
  kind: SelectedNodeKind;
}

export interface EditorRevealRequest {
  id: number;
  filePath: string;
  selection?: {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
  };
}

export interface OpenFilePathOptions {
  asText?: boolean;
  chooseEditor?: boolean;
  startText?: string;
  endText?: string;
  selectToEndOfLine?: boolean;
  makeFrontmost?: boolean;
  /** 1-based line to reveal and select (search results, git jumps). Takes
   *  precedence over startText/endText. */
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
}

export interface EditorSlice {
  // Tabs & Editor
  openTabs: Tab[];
  activeTabId: string | null;
  pendingEditorReveal: EditorRevealRequest | null;

  // Editor state
  cursorPosition: CursorPosition;
  commandPaletteOpen: boolean;

  openExtensionDetail: (ext: InstalledExtension | MarketplaceExtension) => void;

  // ── Quick Open (Ctrl+P) ─────────────────────────────────────────────
  quickOpenOpen: boolean;
  setQuickOpenOpen: (open: boolean) => void;

  /** Registered by MonacoWrapper — formats the active editor document. */
  formatActiveDocument: (() => Promise<void>) | null;
  registerFormatActiveDocument: (fn: (() => Promise<void>) | null) => void;
  /** Registered by MonacoWrapper — runs a Monaco editor action by id
   *  (e.g. 'editor.action.gotoLine') on the active editor and focuses it. */
  runEditorAction: ((actionId: string) => Promise<void>) | null;
  registerRunEditorAction: (fn: ((actionId: string) => Promise<void>) | null) => void;

  // ── Problems (LSP diagnostics) ──────────────────────────────────────
  problems: Problem[];
  updateProblemsForFile: (filePath: string, problems: Problem[]) => void;
  clearProblems: () => void;
  replaceExtensionProblems: (problems: Problem[]) => void;

  openFile: (node: TreeNode) => Promise<void>;
  openFilePath: (
    filePath: string,
    options?: OpenFilePathOptions,
  ) => Promise<{
    success: boolean;
    filePath: string;
    languageId?: string;
    lineCount?: number;
    message?: string;
  }>;
  closeTab: (tabId: string) => Promise<boolean>;
  /** Close every tab except the given one. */
  closeOtherTabs: (tabId: string) => Promise<boolean>;
  closeAllTabs: () => Promise<boolean>;
  /** Close every tab without unsaved changes. */
  closeSavedTabs: () => void;
  /** Activate the tab next to / before the active one (wraps around). */
  cycleTab: (direction: 1 | -1) => void;
  /** Pin/unpin a tab. Pinned tabs move to the front of the tab bar. */
  togglePinTab: (tabId: string) => void;
  /** Reorder tabs: move `sourceId` to `targetId`'s position (drag & drop).
   *  Pinned and unpinned tabs each stay within their own region. */
  moveTab: (sourceId: string, targetId: string) => void;
  setActiveTab: (tabId: string) => void;
  updateTabContent: (tabId: string, content: string) => void;
  clearPendingEditorReveal: (id: number) => void;

  setCursorPosition: (pos: CursorPosition) => void;
  setCommandPaletteOpen: (open: boolean) => void;
}

export interface EditorSettingsSlice {
  /** Monaco / terminal font size in CSS pixels. */
  editorFontSize: number;
  autoSave: boolean;
  formatOnSave: boolean;
  formatOnType: boolean;
  inlayHints: boolean;
  linkedEditing: boolean;
  setLanguageOption: (option: 'inlayHints' | 'linkedEditing', enabled: boolean) => void;
  defaultFormatter: string;
  wordWrap: boolean;
  minimapEnabled: boolean;
  tabSize: number;
  /** Git diff view mode — inline or side-by-side. */
  gitDiffMode: 'inline' | 'side-by-side';

  setGitDiffMode: (mode: 'inline' | 'side-by-side') => void;

  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  setAutoSave: (enabled: boolean) => void;
  setFormatOnSave: (enabled: boolean) => void;
  setFormatOnType: (enabled: boolean) => void;
  setDefaultFormatter: (id: string) => void;
  setWordWrap: (enabled: boolean) => void;
  setMinimapEnabled: (enabled: boolean) => void;
  setTabSize: (size: number) => void;
  setEditorFontSize: (size: number) => void;
}

export type SaveChoice = 'save' | 'discard' | 'cancel' | 'reload' | 'overwrite';
export interface SavePrompt {
  kind: 'close' | 'conflict';
  files: string[];
  missing?: boolean;
  respond: (choice: SaveChoice) => void;
}

export interface SaveSlice {
  /** Debounced auto-save scheduler (no-op when autoSave is off). */
  scheduleAutoSave: (tabId: string) => void;

  saveFile: (tabId?: string, automatic?: boolean, expected?: string) => Promise<boolean>;
  saveAll: () => Promise<boolean>;
  canClose: (ids?: readonly string[]) => Promise<boolean>;
  cancelAutoSave: (id?: string) => void;
  savePrompt: SavePrompt | null;
  saveError: string | null;
  dismissSaveError: () => void;
}

export interface AiSlice {
  // ── AI Panel ────────────────────────────────────────────────────────
  aiPanelVisible: boolean;
  /** Modal: API-key configuration. */
  aiApiKeyModalOpen: boolean;
  /** Providers that have an API key stored (read from main process). */
  aiConfiguredProviders: ProviderId[];
  /** Currently-selected provider/model. */
  aiActiveProvider: ProviderId | null;
  aiActiveModel: string | null;
  /** Model lists by provider, populated lazily after key entry. */
  aiAvailableModels: Partial<Record<ProviderId, string[]>>;
  /** Whether the model dropdown is open. */
  aiModelMenuOpen: boolean;
  /** Whether /init has produced a PROJECT.md for the current workspace. */
  aiInitDone: boolean;
  /** Conversation messages. */
  aiMessages: AIMessage[];
  /** Loop state: idle | streaming | running_tool | awaiting_diff. */
  aiStatus: 'idle' | 'streaming' | 'running_tool' | 'awaiting_diff' | 'initializing';
  /** Bottom-bar status text under the input ("Generando..."). */
  aiStatusText: string;
  /** Pending diff awaiting user decision. */
  aiPendingDiff: PendingDiff | null;
  /** Promise resolver waiting on the diff decision. */
  aiPendingDiffResolver: ((accepted: boolean) => void) | null;

  // ── AI Panel actions ────────────────────────────────────────────────
  toggleAIPanel: () => void;
  setAIApiKeyModalOpen: (open: boolean) => void;

  refreshAIConfig: () => Promise<void>;
  setAIAvailableModels: (provider: ProviderId, models: string[]) => void;
  setAIActive: (provider: ProviderId, model: string) => Promise<void>;
  /** Remove an API key for a provider. If it was the active one, clear it. */
  removeAIProvider: (provider: ProviderId) => Promise<void>;
  setAIModelMenuOpen: (open: boolean) => void;
  addAIMessage: (msg: AIMessage) => void;
  updateAIMessage: (id: string, patch: Partial<AIMessage>) => void;
  appendToAIMessage: (id: string, text: string) => void;
  clearAIConversation: () => void;
  setAIStatus: (status: EditorState['aiStatus'], text?: string) => void;
  setAIInitDone: (done: boolean) => void;
  setAIPendingDiff: (
    diff: PendingDiff | null,
    resolver?: ((accepted: boolean) => void) | null,
  ) => void;
  /** Load conversation history from `.forge/history.json` of the current
   *  workspace (or the provided one). Replaces `aiMessages` and updates
   *  `aiInitDone` based on whether the file exists. */
  loadProjectHistory: (workspacePath: string) => Promise<void>;
  /** Best-effort persist the in-memory `aiMessages` array to
   *  `.forge/history.json`. Only writes when `.forge/` already exists. */
  saveProjectHistory: () => Promise<void>;
  /** Replace `aiMessages` with the loaded array (no IPC). */
  setAIMessages: (messages: AIMessage[]) => void;

  // Agent → editor streaming (real-time code writes)
  /** Set of absolute file paths currently being streamed by the agent.
   *  The Monaco editor consults this set inside its `onChange` handler so
   *  external value updates (driven by `agentStreamAppendTab`) do NOT
   *  trigger a feedback loop that reverts the streamed content back to the
   *  previous in-editor value. Populated by `agentStreamOpenTab` and
   *  cleared by `agentStreamFinalizeTab`. */
  agentStreamingPaths: Set<string>;
  /** Open / activate a tab for the file the agent is about to write,
   *  clearing its content so streamed chunks can be appended live. */
  agentStreamOpenTab: (workspaceRelPath: string) => string | null;
  /** Append decoded content (raw JS string, already unescaped) to the tab
   *  whose path matches `fullPath`. */
  agentStreamAppendTab: (fullPath: string, chunk: string) => void;
  /** After streaming completes, persist the file content to disk. */
  agentStreamFinalizeTab: (fullPath: string) => Promise<void>;
  /** Add / update a live-write entry on the given assistant message. */
  agentLiveWriteUpdate: (
    messageId: string,
    ruta: string,
    patch: Partial<LiveWrite>,
  ) => void;
}

export interface WorkspaceSlice {
  // Workspace
  workspacePath: string | null;
  workspaceName: string | null;
  fileTree: TreeNode[];
  expandedFolders: Set<string>;

  // Sidebar selection (independent of which tab is active in the editor)
  selectedPath: string | null;
  selectedKind: SelectedNodeKind | null;

  // Actions
  openFolder: (folderPath?: string) => Promise<void>;
  refreshFileTree: () => Promise<void>;
  /** Subscribe to file system change events from the workspace watcher.
   *  Re-fetches the file tree on every notification (debounced upstream
   *  in the main process). Returns an unsubscribe function. */
  subscribeToFsChanges: () => () => void;
  toggleFolder: (folderId: string) => void;
  expandFolder: (folderId: string) => void;

  closeWorkspace: () => Promise<boolean>;

  setSelectedPath: (selection: SelectedNode | null) => void;
}

export interface FilesSlice {
  /** Resolve the directory in which a new item should be created based on the
   *  current sidebar selection. */
  resolveCreateParent: () => string | null;
  createNewFile: (parentPath: string, fileName: string) => Promise<void>;
  createNewDirectory: (parentPath: string, dirName: string) => Promise<void>;
  deleteItem: (itemPath: string) => Promise<void>;
  renameItem: (oldPath: string, newName: string) => Promise<void>;
}

export interface LiveServerSlice {
  // ── Live Server ─────────────────────────────────────────────────────
  /** True while the local HTTP server (port 5500) is up. */
  liveServerActive: boolean;
  /** Port the server is bound to (always 5500 today, kept here for future
   *  configurability and to drive the UI label). */
  liveServerPort: number | null;
  /** Absolute path of the directory the server is rooted at. */
  liveServerRoot: string | null;
  /** File name (relative to root) of the HTML page that started the server. */
  liveServerHtmlFile: string | null;
  /** Public URL the user can open in their browser. */
  liveServerUrl: string | null;

  // ── Live Server actions ─────────────────────────────────────────────
  /** Boot the live server with the given HTML file (or its parent folder).
   *  If a server is already running it is restarted on the new file. */
  startLiveServer: (htmlPath: string) => Promise<void>;
  /** Stop the running live server, no-op if not active. */
  stopLiveServer: () => Promise<void>;
  /** Toggle the server using the currently-active HTML file as fallback. */
  toggleLiveServer: (htmlPath?: string) => Promise<void>;
  /** Refresh live-server state from the main process (called on startup). */
  refreshLiveServerStatus: () => Promise<void>;
  /** Internal: applied by the main-process status push channel. */
  _setLiveServerStatus: (payload: {
    active: boolean;
    port: number | null;
    root: string | null;
    htmlFile: string | null;
    url: string | null;
  }) => void;
}

export type EditorState =
  LayoutSlice &
  TerminalSlice &
  GitSlice &
  RemoteSlice &
  UpdateSlice &
  MarketplaceSlice &
  ExtensionSlice &
  EditorSlice &
  EditorSettingsSlice &
  SaveSlice &
  AiSlice &
  WorkspaceSlice &
  FilesSlice &
  LiveServerSlice;

export type Slice<T> = StateCreator<EditorState, [], [], T>;
