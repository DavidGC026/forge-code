// ── Tree Node (file explorer) ──────────────────────────────────────────
export interface TreeNode {
  id: string;
  name: string;
  path: string;
  type: 'file' | 'directory';
  children?: TreeNode[];
}

// ── Terminal Disposable ────────────────────────────────────────────────
export interface TerminalDisposable {
  dispose: () => void;
}

// ── File system change event (workspace watcher) ───────────────────────
export interface FsChangeEvent {
  /** chokidar event name: 'add' | 'unlink' | 'addDir' | 'unlinkDir' | 'change' */
  reason: 'add' | 'unlink' | 'addDir' | 'unlinkDir' | 'change' | string;
  /** Absolute path that triggered the event. */
  path: string;
}

// ── AI / Agent ─────────────────────────────────────────────────────────
export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'qwen'
  | 'kimi';

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  hint?: string;
  staticModels?: string[];
}

export interface ChatRole {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * A single AI conversation entry as displayed in the right-panel UI.
 *
 * - 'user': prompt typed by the user.
 * - 'assistant': agent's plain-text reply (may stream).
 * - 'tool': UI marker for an in-progress or completed tool execution.
 * - 'system': internal notes (not normally displayed).
 */
export type AIRole = 'user' | 'assistant' | 'tool' | 'system';

export interface AIToolCall {
  /** Name of the tool the agent invoked. */
  name: 'leer_archivo' | 'escribir_archivo' | 'listar_carpeta' | 'buscar_en_proyecto' | string;
  /** Arguments passed to the tool. */
  args: Record<string, unknown>;
  /** Pretty status text shown in the UI ("Editando archivo...", "Leyendo …"). */
  statusLabel: string;
  /** Has the tool finished? */
  done: boolean;
  /** Affected file paths, populated once the tool resolves. */
  paths?: string[];
  /** Did the tool error out? */
  error?: string;
  /** Was the action rejected by the user via the diff modal? */
  rejected?: boolean;
}

/**
 * Real-time "writing into editor" indicator displayed inside an assistant
 * message bubble while the agent streams code into a file. The actual code
 * content lives in the editor tab — only the status icon + path is shown in
 * the chat panel.
 */
export interface LiveWrite {
  /** Workspace-relative file path the agent is writing. */
  ruta: string;
  /** True once the write tool block has fully closed. */
  done: boolean;
}

export interface AIMessage {
  /** Local id (uuid-ish). */
  id: string;
  role: AIRole;
  content: string;
  /** Tool calls attached to this assistant message (in execution order). */
  toolCalls?: AIToolCall[];
  /** While true, the message is still being streamed. */
  streaming?: boolean;
  /** Error text, if the streaming step failed. */
  error?: string;
  /** Live "Escribiendo en archivo.ts…" indicators rendered in the chat panel
   *  while the agent streams `escribir_archivo` content directly into the
   *  editor. Mirrors `toolCalls` for writes but updates in real-time. */
  liveWrites?: LiveWrite[];
}

export interface PendingDiff {
  /** Original file content (read from disk before applying). */
  before: string;
  /** Proposed new content (from the agent's escribir_archivo call). */
  after: string;
  /** Absolute path the agent wants to modify. */
  filePath: string;
  /** Display path (relative when possible). */
  relPath: string;
}

export interface GitFileVersions {
  original: string;
  modified: string;
}

export interface ReplaceLinePreview {
  line: number;
  before: string;
  after: string;
}

export interface ReplaceFilePreview {
  path: string;
  count: number;
  previews: ReplaceLinePreview[];
}

export interface ReplacePreviewResult {
  search: string;
  replace: string;
  changes: ReplaceFilePreview[];
  filesChanged: number;
  totalReplacements: number;
  applied: boolean;
}

// ── Git (Source Control) ────────────────────────────────────────────────

export interface GitChange {
  /** Path relative to the repo root, forward slashes. */
  relPath: string;
  /** Staged (index) status letter: M/A/D/R/C/U/? or space. */
  x: string;
  /** Working-tree status letter. */
  y: string;
}

export interface GitStatusPayload {
  isRepo: boolean;
  branch: string | null;
  changes: GitChange[];
  /** Commits ahead of the upstream (pending push). 0 when no upstream. */
  ahead: number;
  /** Commits behind the upstream (pending pull). 0 when no upstream. */
  behind: number;
  /** The current branch tracks a remote branch. */
  hasUpstream: boolean;
  /** The repo has at least one remote configured. */
  hasRemote: boolean;
}

export interface GitLogEntry {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitBranchEntry {
  name: string;
  current: boolean;
  remote: boolean;
}

// ── Claude Code IDE bridge ─────────────────────────────────────────────

export interface ClaudeIdeSelection {
  text: string;
  filePath: string;
  fileUrl: string;
  selection: {
    start: { line: number; character: number };
    end: { line: number; character: number };
    isEmpty: boolean;
  };
}

export interface ClaudeIdeOpenEditor {
  uri: string;
  filePath: string;
  isActive: boolean;
  label: string;
  languageId: string;
  isDirty: boolean;
  lineCount: number;
}

export interface ClaudeIdeEditorState {
  workspacePath: string | null;
  workspaceName: string | null;
  openEditors: ClaudeIdeOpenEditor[];
}

export type ClaudeCommand = 'openFile' | 'saveDocument' | 'closeTab';
export type ClaudeArgs = {
  filePath?: string;
  tabName?: string;
  startText?: string;
  endText?: string;
  selectToEndOfLine?: boolean;
  makeFrontmost?: boolean;
};
export type ClaudeReply = { success: boolean; filePath?: string; message?: string; saved?: boolean } | { closed: boolean };
export type AiStreamEvent = { event: 'delta' | 'error'; data: string } | { event: 'done'; data: null };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isAiStreamEvent(payload: unknown): payload is AiStreamEvent {
  if (!object(payload)) return false;
  return (payload.event === 'done' && payload.data === null)
    || ((payload.event === 'delta' || payload.event === 'error') && typeof payload.data === 'string');
}

type ClaudeRequest = { id: number; command: ClaudeCommand; args: ClaudeArgs };
export function isClaudeRequest(payload: unknown): payload is ClaudeRequest {
  if (!object(payload) || !Number.isSafeInteger(payload.id) || !object(payload.args)) return false;
  const { command, args } = payload;
  if (command !== 'openFile' && command !== 'saveDocument' && command !== 'closeTab') return false;
  for (const key of ['filePath', 'tabName', 'startText', 'endText']) {
    if (args[key] !== undefined && typeof args[key] !== 'string') return false;
  }
  return (args.selectToEndOfLine === undefined || typeof args.selectToEndOfLine === 'boolean')
    && (args.makeFrontmost === undefined || typeof args.makeFrontmost === 'boolean');
}
