import { displayPath } from './store/utils/editorPaths.ts';
import { associations } from './extensions/languageAssociations.ts';

import type { ElectronAPI } from '../electron/contracts/desktop-api';
import type { MarketplaceExtensionPayload as MarketplaceExtension } from '../electron/extensions/domain/extension-dto';
export type { ElectronAPI, MarketplaceExtension };
export type {
  TreeNode, TerminalDisposable, FsChangeEvent, ProviderId, ProviderInfo, ChatRole, AIRole, AIToolCall,
  LiveWrite, AIMessage, PendingDiff, GitFileVersions, ReplaceLinePreview, ReplaceFilePreview,
  ReplacePreviewResult, GitChange, GitStatusPayload, GitLogEntry, GitBranchEntry, ClaudeIdeSelection,
  ClaudeIdeOpenEditor, ClaudeIdeEditorState, ClaudeCommand, ClaudeArgs, ClaudeReply, AiStreamEvent,
} from '../electron/contracts/workbench';
export type { LspPosition, LspRange, LspDiagnostic, LspPublishDiagnosticsParams } from '../electron/contracts/lsp';
export type {
  WorkspaceTrustStatus, ExtensionHostStatePayload, ExtensionHostEventPayload,
  ExtensionCommandRegistration, ExtensionCommandResult, EditorSyncPayload, EditorApplyEditsRequest,
  EditorShowRequest, DocumentSyncPayload, SafeModeStatus, SafeModeResult, ExtensionHostMessage,
  ExtensionActivationReport, ExtensionApi,
} from '../electron/contracts/extension-api';
export type {
  ExtensionHostStatus, ExtensionHostState, ExtensionHostEvent,
} from '../electron/extensions/application/ports/extension-host';
export type {
  ExtensionThemePayload as ExtensionTheme, ExtensionSnippetsPayload as ExtensionSnippets,
  ExtensionLanguageConfigPayload as ExtensionLanguageConfiguration, ExtensionLanguagePayload as ExtensionLanguageContribution,
  ExtensionIconThemePayload as ExtensionIconTheme, ExtensionCompatibilityLevel, ExtensionCompatibilityBlocker,
  ExtensionCompatibilityReport, ExtensionCapabilitySupportPayload as ExtensionCapabilitySupport,
  ExtensionCapabilitiesPayload as ExtensionCapabilities, InstalledExtensionPayload as InstalledExtension,
  ExtensionMenuItemPayload as ExtensionMenuItem, ExtensionGrammarPayload as ExtensionGrammar,
  ExtensionCommandPayload as ExtensionCommandContribution, ExtensionKeybindingPayload as ExtensionKeybinding,
  ExtensionSettingPayload as ExtensionSetting, ExtensionConfigurationValuePayload as ExtensionConfigurationValue,
  ExtensionUpdatePayload as ExtensionUpdateInfo, MarketplaceSearchPayload as MarketplaceSearchResult,
  MarketplaceExtensionDetailPayload as MarketplaceExtensionDetail,
} from '../electron/extensions/domain/extension-dto';
export type ExtensionTrustActivation = 'allowed' | 'limited' | 'blocked';

// ── Editor Tab ─────────────────────────────────────────────────────────
export interface Tab {
  id: string;
  name: string;
  path: string;
  content: string;
  savedContent: string;
  language: string;
  isUnsaved: boolean;
  /** Pinned tabs stay at the front of the tab bar and survive
   *  "Close All" / "Close Others" / "Close Saved". */
  pinned?: boolean;
  /** When set, the tab is an image preview (rendered in ImageViewer) rather
   *  than a Monaco text editor. Contains a data: URL for the image bytes. */
  imageDataUrl?: string;
  /** File size in bytes — displayed in the image-viewer info bar. */
  fileSize?: number;
  /** When set, the tab renders a read-only Git diff instead of the editor. */
  gitDiff?: {
    relPath: string;
    staged: boolean;
    original: string;
    modified: string;
    /** inline = unified diff editor; side-by-side = split view. */
    mode: 'inline' | 'side-by-side';
    /** Historical diff from Timeline (commit vs parent). */
    commitHash?: string;
    commitLabel?: string;
    provider?: string;
  };
  /** When set, the tab renders a marketplace extension-detail page (icon,
   *  stats, README, contributions) instead of a Monaco text editor. */
  extension?: MarketplaceExtension;
  mounted?: { key: number; owner: string; writable: boolean; stamp: number; disconnected?: string; error?: string };
  virtual?: import('../electron/extensions/domain/virtual-documents').VirtualEditor;
  notebook?: import('../electron/extensions/domain/notebook-protocol').BookModel;
  custom?: import('../electron/extensions/domain/webviews').WebPanel;
  webview?: import('../electron/extensions/domain/webviews').WebPanel;
}

// ── Image file detection ───────────────────────────────────────────────
export const imageExtensions = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'svg',
] as const;

export function isImageFile(filePath: string): boolean {
  const name = filePath.split('/').pop() || filePath.split('\\').pop() || '';
  if (!name.includes('.')) return false;
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return (imageExtensions as readonly string[]).includes(ext);
}

/** Returns true for .html / .htm files (case-insensitive). */
export function isHtmlFile(filePath: string): boolean {
  const name = filePath.split('/').pop() || filePath.split('\\').pop() || '';
  if (!name.includes('.')) return false;
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return ext === 'html' || ext === 'htm';
}

// ── Sidebar Panel Types ────────────────────────────────────────────────
export type SidebarPanel = `view:${string}` | 'explorer' | 'search' | 'git' | 'debug' | 'extensions' | 'settings' | 'agents';

// ── Bottom Panel Tab Types ─────────────────────────────────────────────
export type BottomTab = 'terminal' | 'problems' | 'output' | 'debug';

/** Dedicated agent CLI terminals (Codex, Claude Code, Cursor Agent, Antigravity). */
export type AgentTerminalId = 'codex' | 'claude' | 'cursor-agent' | 'agy';

export interface TerminalSession {
  /** Client-side session id (stable across pty restarts). */
  id: string;
  label: string;
  ptyId: string | null;
  agentId: AgentTerminalId | null;
  extensionId?: string;
  virtual?: boolean;
  preserveFocus?: boolean;
  /** Queued until the pty for this session mounts. */
  pendingCommand: string | null;
}

// ── Cursor Position ────────────────────────────────────────────────────
export interface CursorPosition {
  line: number;
  column: number;
}

// ── Command ────────────────────────────────────────────────────────────
export interface Command {
  id: string;
  label: string;
  /** Category shown as group header (File, View, Git, …). */
  category?: string;
  /** Extra terms for fuzzy search. */
  keywords?: string[];
  shortcut?: string;
  action: () => void;
}

// ── File Extension → Language Mapping ──────────────────────────────────
export const extensionToLanguage: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  json: 'json',
  jsonc: 'json',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  go: 'go',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  h: 'c',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  svg: 'xml',
  sql: 'sql',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  dockerfile: 'dockerfile',
  graphql: 'graphql',
  vue: 'html',
  toml: 'toml',
  ini: 'ini',
  env: 'plaintext',
  txt: 'plaintext',
  log: 'plaintext',
  gitignore: 'plaintext',
};

export function getLanguageFromPath(filePath: string): string {
  filePath = displayPath(filePath);
  const name = filePath.split(/[\\/]/).pop() || '';
  const contributed = associations.language(filePath);
  if (contributed) return contributed;
  // Handle dotfiles like .gitignore, Dockerfile, etc.
  const lowerName = name.toLowerCase();
  if (lowerName === 'dockerfile') return 'dockerfile';
  if (lowerName === 'makefile') return 'plaintext';

  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  return Object.prototype.hasOwnProperty.call(extensionToLanguage, ext) ? extensionToLanguage[ext] : associations.jsonFile(name) ? 'json' : 'plaintext';
}

export interface Problem {
  extensionId?: string;
  filePath: string;
  message: string;
  severity: 1 | 2 | 3 | 4;
  source: string;
  code?: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
