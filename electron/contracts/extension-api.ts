import type { CatalogChoice, CatalogVersion } from '../extensions/domain/catalog';
import type {
  ExtensionConfigurationValuePayload,
  ExtensionListPayload,
  ExtensionUpdatePayload,
  InstalledExtensionPayload,
  MarketplaceExtensionDetailPayload,
  MarketplaceSearchPayload,
  WorkspaceTrustStatusPayload,
} from '../extensions/domain/extension-dto';
import type {
  ExtensionHostEvent,
  ExtensionHostState,
} from '../extensions/application/ports/extension-host';

/** Trust of the open workspace, as pushed to and read by the renderer. */
export type WorkspaceTrustStatus = WorkspaceTrustStatusPayload;

/** Extension host state and traffic, as the renderer observes them. The
 *  types come from the application port so both sides stay in step. */
export type ExtensionHostStatePayload = ExtensionHostState;
export type ExtensionHostEventPayload = ExtensionHostEvent;

/** One command the running host can execute, and who owns it. */
export interface ExtensionCommandRegistration {
  command: string;
  extensionId: string;
}

/** Result of running an extension command. Failures arrive as data, with
 *  the RPC code, so the renderer can tell "not registered" from "the
 *  extension threw" without matching message text. */
export type ExtensionCommandResult =
  | { ok: true; result: unknown }
  | { ok: false; error: { code: string; message: string } };

/** Editor layout as the extension host sees it. */
export interface EditorSyncPayload {
  editors: {
    uri: string;
    viewColumn: number;
    pinned?: boolean;
    active?: boolean;
    focused?: boolean;
    panel?: import('../extensions/domain/editor-tabs').PanelTab;
    options?: { tabSize: number; insertSpaces: boolean; indentSize: number };
    selections: {
      anchorLine: number;
      anchorCharacter: number;
      activeLine: number;
      activeCharacter: number;
    }[];
    visibleRanges?: { startLine: number; endLine: number }[];
  }[];
  activeUri: string | null;
}

/** A request from an extension to edit an open buffer. */
export interface EditorApplyEditsRequest {
  expected: string;
  id: number;
  uri: string;
  edits: {
    startLine: number;
    startCharacter: number;
    endLine: number;
    endCharacter: number;
    newText: string;
  }[];
}

/** A request from an extension to reveal a document. */
export interface EditorShowRequest {
  virtual?: import('../extensions/domain/virtual-documents').VirtualPresentation;
  asText?: boolean;
  id: number;
  uri: string;
  preserveFocus: boolean;
  viewColumn?: number;
}

/** One buffer event for the extension host's document mirror. */
export type DocumentSyncPayload =
  | {
      kind: 'open';
      document: {
        uri: string;
        languageId: string;
        version: number;
        content: string;
        isDirty: boolean;
      };
    }
  | { kind: 'change'; uri: string; version: number; content: string; isDirty?: boolean }
  | { kind: 'save'; uri: string; version?: number; content?: string }
  | { kind: 'close'; uri: string };

/** Whether Forge is running with every extension inert, and why. */
export interface SafeModeStatus {
  active: boolean;
  source: 'off' | 'command-line' | 'user';
  /** False when `--disable-extensions` holds it on: only a relaunch helps. */
  canDisable: boolean;
  reason: string | null;
}

export type SafeModeResult =
  | { ok: true; status: SafeModeStatus }
  | { ok: false; error: string; status: SafeModeStatus };

/** A message an extension asked Forge to show. `items` are buttons; the
 *  renderer answers with the chosen one, or null when dismissed. */
export interface ExtensionHostMessage {
  id: number;
  severity: 'info' | 'warn' | 'error';
  message: string;
  items: string[];
  extensionId: string | null;
}

/** What activated, how long it took and what failed, for the host UI. */
export interface ExtensionActivationReport {
  metrics: { id: string; reason: string; durationMs: number; at: number }[];
  failures: { id: string; reason: string; code: string; message: string; at: number }[];
}

export type ExtensionApi = {
  tasks: import('../extensions/domain/tasks').TaskApi;
  tests: import('../extensions/domain/testing').TestApi;
  debug: import('../extensions/domain/debug').DebugApi;
  webviews: import('../extensions/domain/webviews').WebApi;
  notebooks: import('../extensions/domain/notebook-protocol').NotebookApi;
  jsonSchemas: () => Promise<import('../extensions/domain/json-schema').JsonResource[]>;
  health: import('../extensions/domain/extension-health').HealthApi;
  updates: import('../extensions/domain/extension-updates').UpdateApi;
  mounts: import('../extensions/domain/virtual-files').MountApi;
  auth: import('../extensions/domain/authentication').AuthApi;
  scm: import('../extensions/domain/scm').ScmApi;
  trees: import('../extensions/domain/trees').TreesApi;
  providers: import('../extensions/domain/providers').ProvidersApi;
  decorations: import('../extensions/domain/decorations').DecorationsApi;
  diagnostics: import('../extensions/domain/diagnostics').DiagnosticsApi;
  ui: import('../extensions/domain/workbench-ui').ExtensionUiApi;
  onHostMessageClosed: (fn: (id: number) => void) => { dispose: () => void };
  installVsix: () => Promise<InstalledExtensionPayload | null>;
  versions: (id: string) => Promise<CatalogVersion[]>;
  installFromOpenVsx: (extensionId: string, choice?: CatalogChoice) => Promise<InstalledExtensionPayload>;
  recommendations: (workspace: string) => Promise<import('../extensions/domain/recommendations').Recommendations>;
  searchOpenVsx: (query: string, size?: number, offset?: number) => Promise<MarketplaceSearchPayload>;
  detail: (extensionId: string, version?: string) => Promise<MarketplaceExtensionDetailPayload>;
  list: () => Promise<ExtensionListPayload>;
  uninstall: (id: string) => Promise<boolean>;
  setEnabled: (id: string, enabled: boolean) => Promise<boolean>;
  checkUpdates: () => Promise<ExtensionUpdatePayload[]>;
  rollback: (id: string) => Promise<InstalledExtensionPayload>;
  listConfiguration: () => Promise<ExtensionConfigurationValuePayload[]>;
  /** `undefined` clears the value in the given scope (default: user). */
  setConfigurationValue: (
    key: string,
    value: unknown,
    scope?: 'user' | 'workspace',
    language?: string,
  ) => Promise<boolean>;
  /** Fires after every configuration write ('*' = workspace switched). */
  onConfigurationChanged: (
    callback: (key: string) => void,
  ) => { dispose: () => void };
  /** Trust of the open workspace; Restricted Mode is the default. */
  trustStatus: () => Promise<WorkspaceTrustStatus>;
  sshProfile: import('../extensions/domain/ssh-profile').SshProfileApi;
  setSshPermission: (workspace: string, id: string, version: string, allow: boolean) => Promise<boolean>;
  /** Records that the user trusts the open workspace. Rejects when there
   *  is none open or it is remote. */
  grantWorkspaceTrust: (workspace?: string) => Promise<WorkspaceTrustStatus>;
  /** Returns the open workspace to Restricted Mode. */
  revokeWorkspaceTrust: () => Promise<WorkspaceTrustStatus>;
  /** Fires after every trust decision and on workspace switch. */
  onTrustChanged: (
    callback: (status: WorkspaceTrustStatus) => void,
  ) => { dispose: () => void };
  /** Extension host: observable state only — the renderer never speaks
   *  to the host directly, main brokers every exchange. */
  hostState: () => Promise<ExtensionHostStatePayload>;
  restartHost: () => Promise<ExtensionHostStatePayload>;
  /** State transitions, aggregated logs and dropped-message notices. */
  onInventoryChanged: (callback: () => void) => { dispose(): void };
  onHostEvent: (
    callback: (event: ExtensionHostEventPayload) => void,
  ) => { dispose: () => void };
  /** Commands the live generation has registered. */
  hostCommands: () => Promise<ExtensionCommandRegistration[]>;
  /** Pushed whenever that set changes (activation, deactivation, restart). */
  onHostCommandsChanged: (
    callback: (commands: ExtensionCommandRegistration[]) => void,
  ) => { dispose: () => void };
  /** Runs an extension command, activating its owner on demand. */
  executeCommand: (command: string, args?: unknown[]) => Promise<ExtensionCommandResult>;
  /** Activation timings and failures of the live generation. */
  activationReport: () => Promise<ExtensionActivationReport>;
  onActivationChanged: (
    callback: (report: ExtensionActivationReport) => void,
  ) => { dispose: () => void };
  /** Reports the language the user is looking at, for `onLanguage:`. */
  notifyLanguage: (language: string) => void;
  /** Mirrors an open buffer for `workspace.textDocuments`. */
  prepareSave: (uri: string, version: number, reason: 1 | 2 | 3) => Promise<string | null | false>;
  syncDocument: (event: DocumentSyncPayload) => void;
  /** Publishes the editor layout for `window.activeTextEditor`. */
  onEditorCommand(callback: (request: import('../extensions/domain/editor-commands').EditorCommandRequest) => void):
    { dispose(): void };
  respondEditorCommand(id: number, success: boolean): void;
  syncEditors: (payload: EditorSyncPayload) => void;
  /** Extensions asking to reveal a document (`showTextDocument`). */
  onShowDocument: (
    callback: (request: EditorShowRequest) => void,
  ) => { dispose: () => void };
  /** Answers one, with whether the document ended up visible. */
  respondShowDocument: (id: number, shown: boolean) => void;
  /** Extensions editing an open buffer (`applyEdit`). */
  onApplyEdits: (
    callback: (request: EditorApplyEditsRequest) => void,
  ) => { dispose: () => void };
  /** Answers one, with whether the edits were applied. */
  respondApplyEdits: (id: number, applied: boolean) => void;
  onCloseDocument: (fn: (request: { id: number; uri: string; expected: string; viewColumn?: number }) => void) => { dispose: () => void };
  respondCloseDocument: (id: number, closed: boolean) => void;
  onSaveDocument: (fn: (request: { id: number; uri: string; expected: string }) => void) => { dispose: () => void };
  respondSaveDocument: (id: number, saved: boolean) => void;
  /** Messages extensions ask Forge to show (`window.show*Message`). */
  onHostMessage: (
    callback: (message: ExtensionHostMessage) => void,
  ) => { dispose: () => void };
  /** Answers one, with the picked item or null when dismissed. */
  respondHostMessage: (id: number, selection: string | null) => void;
  /** Safe Mode: Forge running with every extension inert. */
  safeModeStatus: () => Promise<SafeModeStatus>;
  setSafeMode: (enabled: boolean, reason?: string) => Promise<SafeModeResult>;
  onSafeModeChanged: (
    callback: (status: SafeModeStatus) => void,
  ) => { dispose: () => void };
  setActiveTheme: (themeId: string | null) => Promise<boolean>;
  setProductIconTheme: (id: string | null) => Promise<boolean>;
  setActiveIconTheme: (iconThemeId: string | null) => Promise<boolean>;
};
