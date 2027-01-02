import type { Tab } from '../types';
import type { PanelTab } from '../../electron/extensions/domain/editor-tabs';
// ── Buffer mirroring for the Extension Host (renderer) ──────────────────
//
// Keeps main's `DocumentMirror` in step with what the user is actually
// looking at. Versions are minted here because the renderer is the only
// place that knows the order in which the buffer really changed; main takes
// them as given and a future `WorkspaceEdit` verifies against them.
//
// Changes are debounced, and content travels whole. That is the same
// strategy `src/lsp/client.ts` already uses to keep the language server in
// step, and reusing it avoids a second, differently-behaved notion of "the
// current text" for the same file.
//
// Erasable TypeScript with injected collaborators, like the rest of
// `src/extensions/`: it is tested with `node --test` and no DOM.

export interface DocumentSyncEventPayload {
  kind: 'open' | 'change' | 'save' | 'close';
  [key: string]: unknown;
}

export interface DocumentSyncOptions {
  /** Sends one event to main. Injected, so tests need no IPC. */
  send: (event: DocumentSyncEventPayload) => void;
  /** Debounce window for `change`. */
  debounceMs?: number;
  setTimer?: (handler: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface TrackedDocument {
  uri: string;
  languageId: string;
  version: number;
  /** Last content actually sent, to skip no-op changes. */
  sentContent: string;
  pendingContent: string | null;
  pendingDirty: boolean;
  timer: unknown;
}

export class DocumentSyncService {
  private readonly documents = new Map<string, TrackedDocument>();
  private readonly options: Required<Omit<DocumentSyncOptions, 'send'>> & {
    send: (event: DocumentSyncEventPayload) => void;
  };

  constructor(options: DocumentSyncOptions) {
    this.options = {
      send: options.send,
      // Long enough that a burst of typing is one event, short enough that
      // an extension reacting to edits does not feel stale.
      debounceMs: options.debounceMs ?? 300,
      setTimer: options.setTimer ?? ((handler, delay) => setTimeout(handler, delay)),
      clearTimer: options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)),
    };
  }

  /** Buffers currently mirrored. */
  get tracked(): string[] {
    return [...this.documents.keys()];
  }

  /** A provider may be requested immediately after typing. Drain the
   * debounce before matching against the host's document revision. */
  revisionFor(uri: string, content: string): number | undefined {
    const document = this.documents.get(uri);
    if (!document || (document.pendingContent ?? document.sentContent) !== content) return;
    this.flush(uri);
    return document.version;
  }

  open(uri: string, languageId: string, content: string, isDirty = false): void {
    const existing = this.documents.get(uri);
    if (existing) {
      // Re-opening a tracked file is a change: `didOpen` twice makes
      // extensions register duplicate listeners for the same document.
      this.change(uri, content, isDirty);
      return;
    }
    this.documents.set(uri, {
      uri,
      languageId,
      version: 1,
      sentContent: content,
      pendingContent: null,
      pendingDirty: isDirty,
      timer: null,
    });
    this.options.send({
      kind: 'open',
      document: { uri, languageId, version: 1, content, isDirty },
    });
  }

  change(uri: string, content: string, isDirty = true): void {
    const document = this.documents.get(uri);
    if (!document) return;
    // Monaco fires for programmatic writes too (agents streaming into a
    // buffer, for one); an identical content is not a change.
    if (content === document.sentContent && document.pendingContent === null) return;

    document.pendingContent = content;
    document.pendingDirty = isDirty;
    if (document.timer !== null) this.options.clearTimer(document.timer);
    document.timer = this.options.setTimer(() => {
      document.timer = null;
      const pending = document.pendingContent;
      document.pendingContent = null;
      if (pending === null || pending === document.sentContent) return;
      document.version += 1;
      document.sentContent = pending;
      this.options.send({
        kind: 'change',
        uri,
        version: document.version,
        content: pending,
        isDirty,
      });
    }, this.options.debounceMs);
  }

  /** Sends whatever is pending right now. Called before events where being
   *  behind would be wrong — a save, mostly. */
  flush(uri: string): void {
    const document = this.documents.get(uri);
    if (!document || document.timer === null) return;
    this.options.clearTimer(document.timer);
    document.timer = null;
    const pending = document.pendingContent;
    document.pendingContent = null;
    if (pending === null || pending === document.sentContent) return;
    document.version += 1;
    document.sentContent = pending;
    this.options.send({
      kind: 'change',
      uri,
      version: document.version,
      content: pending,
      isDirty: document.pendingDirty,
    });
  }

  save(uri: string, content?: string): void {
    const document = this.documents.get(uri);
    if (!document) return;
    // The save must not race a pending change: an extension reacting to
    // `onDidSave` reads the document, and it has to be the saved text.
    this.flush(uri);
    if (typeof content === 'string' && content !== document.sentContent) {
      document.version += 1;
      document.sentContent = content;
    }
    this.options.send({
      kind: 'save',
      uri,
      version: document.version,
      content: document.sentContent,
    });
  }

  close(uri: string): void {
    const document = this.documents.get(uri);
    if (!document) return;
    if (document.timer !== null) this.options.clearTimer(document.timer);
    this.documents.delete(uri);
    this.options.send({ kind: 'close', uri });
  }

  /** Reconciles the tracked set against the tabs that are actually open.
   *  One call handles both new tabs and closed ones, which is what keeps
   *  this from drifting when a tab disappears without notice. */
  syncOpenDocuments(
    tabs: readonly { path: string; language: string; content: string; isUnsaved?: boolean }[],
  ): string[] {
    const changedLanguages = new Set<string>();
    const alive = new Set<string>();
    for (const tab of tabs) {
      if (!tab.path) continue;
      alive.add(tab.path);
      const existing = this.documents.get(tab.path);
      if (existing && existing.languageId !== tab.language) {
        // VS Code models a language change as close followed by open.
        // The fresh event carries the current text, including pending edits.
        this.close(tab.path);
        changedLanguages.add(tab.language);
      }
      if (this.documents.has(tab.path)) this.change(tab.path, tab.content, tab.isUnsaved === true);
      else this.open(tab.path, tab.language, tab.content, tab.isUnsaved === true);
    }
    for (const uri of this.tracked) {
      if (!alive.has(uri)) this.close(uri);
    }
    return [...changedLanguages];
  }

  /** Drops everything without notifying: used when the workspace changes,
   *  where main clears its own mirror too. */
  reset(): void {
    for (const document of this.documents.values()) {
      if (document.timer !== null) this.options.clearTimer(document.timer);
    }
    this.documents.clear();
  }
}

// ── Editor layout ───────────────────────────────────────────────────────
//
// Which editors are visible, where the caret is, and which one has focus.
// Published whole on every change: there is a handful of editors, and a
// list is easier to reconcile correctly than a stream of moves.

export interface EditorLayoutSelection {
  anchorLine: number;
  anchorCharacter: number;
  activeLine: number;
  activeCharacter: number;
}

export interface EditorLayoutEntry {
  panel?: PanelTab;
  /** The tab its group is showing. */
  active?: boolean;
  /** The active tab of the group with the focus. At most one entry. */
  focused?: boolean;
  options?: { tabSize: number; insertSpaces: boolean; indentSize: number };
  uri: string;
  viewColumn: number;
  pinned?: boolean;
  selections: EditorLayoutSelection[];
  visibleRanges?: { startLine: number; endLine: number }[];
}

export interface EditorLayout {
  editors: EditorLayoutEntry[];
  activeUri: string | null;
}

export interface EditorSyncOptions {
  send: (layout: EditorLayout) => void;
}

export class EditorSyncService {
  private last = '';
  // Assigned in the constructor body, not as a parameter property: these
  // modules are loaded by `node --test` through type stripping, which only
  // accepts erasable TypeScript.
  private readonly options: EditorSyncOptions;

  constructor(options: EditorSyncOptions) {
    this.options = options;
  }

  /** Sends the layout if it actually changed. The caret fires events on
   *  every keystroke, and re-publishing an identical layout would make the
   *  busiest channel in the app the one that carries no information. */
  publish(layout: EditorLayout): void {
    const fingerprint = JSON.stringify(layout);
    if (fingerprint === this.last) return;
    this.last = fingerprint;
    this.options.send(layout);
  }

  reset(): void {
    this.last = '';
  }
}

/** Builds the layout from the workbench's own vocabulary (tabs + caret), so
 *  the component that knows Monaco does not have to know the wire shape. */
export function buildEditorLayout(
  tabs: readonly { path: string; pinned?: boolean }[],
  activePath: string | null,
  selectionsByPath: Readonly<Record<string, EditorLayoutSelection[]>> = {},
  optionsByPath: Readonly<Record<string, EditorLayoutEntry['options']>> = {},
): EditorLayout {
  const editors = tabs
    .filter((tab) => Boolean(tab.path))
    .map((tab) => ({
      uri: tab.path,
      // `withPanelTabs` replaces it with the group which shows the tab.
      viewColumn: 1,
      ...(tab.pinned && { pinned: true }),
      ...(optionsByPath[tab.path] && { options: optionsByPath[tab.path] }),
      selections: selectionsByPath[tab.path] ?? [
        { anchorLine: 0, anchorCharacter: 0, activeLine: 0, activeCharacter: 0 },
      ],
    }));

  return {
    editors,
    activeUri: activePath && editors.some((editor) => editor.uri === activePath)
      ? activePath
      : null,
  };
}

function panelFor(tab: Tab): PanelTab | undefined {
  const label = tab.name;
  if (tab.webview) return { kind: 'webview', type: tab.webview.type, label, dirty: false };
  const file = tab.path;
  if (tab.notebook) return { kind: 'notebook', file, type: tab.notebook.type, label, dirty: tab.notebook.dirty };
  if (tab.custom) return { kind: 'custom', file, type: tab.custom.type, label, dirty: tab.isUnsaved };
  if (tab.imageDataUrl) return { kind: 'custom', file, type: 'forge.image', label, dirty: false };
  if (tab.gitDiff) {
    const { staged, commitHash, provider } = tab.gitDiff;
    return { kind: 'diff', file, label, dirty: false, base: commitHash ? commitHash + '^' :
      provider ? 'original' : staged ? 'HEAD' : 'index', modified: commitHash ?? (staged ? 'index' : undefined) };
  }
}

type LayoutGroup = { tabs: readonly string[]; active: string | null };
/** Adds the tabs without text and the column of each one. A document shown
 * by both groups appears twice, once per column. */
export function withPanelTabs(layout: EditorLayout, tabs: Tab[], active: string | null,
  groups: readonly LayoutGroup[] = [{ tabs: tabs.map(tab => tab.id), active }], focused = 0): EditorLayout {
  const text = new Map(layout.editors.map(entry => [entry.uri, entry]));
  const out: EditorLayout = { editors: [], activeUri: null };
  groups.forEach((group, index) => {
    for (const tab of tabs) {
      if (tab.extension || !group.tabs.includes(tab.id)) continue;
      const panel = panelFor(tab);
      const item = panel ? { uri: 'forge-tab:' + tab.id, panel, pinned: !!tab.pinned, selections: [] } : text.get(tab.path);
      if (!item) continue;
      const shown = tab.id === group.active;
      const current = shown && index === focused;
      out.editors.push({ ...item, viewColumn: index + 1, ...(shown && { active: true }), ...(current && { focused: true }) });
      if (current) out.activeUri = item.uri;
    }
  });
  return out;
}

// ── Applying edits off-screen ───────────────────────────────────────────

export interface TextEditPayload {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
  newText: string;
}

/**
 * Applies edits to a buffer that has no Monaco model on screen.
 *
 * Same rules main validated with: offsets are resolved against the original
 * text and applied back-to-front, so every position stays valid. Returns
 * null when something does not add up, which the caller reports as "not
 * applied" rather than writing a half-edited buffer.
 */
export function applyEditsToText(content: string, edits: TextEditPayload[]): string | null {
  const starts = [0];
  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === '\n') starts.push(index + 1);
  }

  const offsetAt = (line: number, character: number): number => {
    const clampedLine = Math.min(Math.max(0, line), starts.length - 1);
    const start = starts[clampedLine];
    const nextStart = clampedLine + 1 < starts.length ? starts[clampedLine + 1] : content.length;
    let lineLength = nextStart - start;
    if (nextStart > start && content[nextStart - 1] === '\n') {
      lineLength -= (nextStart >= start + 2 && content[nextStart - 2] === '\r') ? 2 : 1;
    }
    return start + Math.min(Math.max(0, character), Math.max(0, lineLength));
  };

  const resolved = edits.map((edit) => {
    const a = offsetAt(edit.startLine, edit.startCharacter);
    const b = offsetAt(edit.endLine, edit.endCharacter);
    return { start: Math.min(a, b), end: Math.max(a, b), newText: edit.newText };
  });

  const ordered = resolved
    .map((edit, index) => ({ edit, index }))
    .sort((a, b) => (a.edit.start - b.edit.start) || (a.index - b.index))
    .map((entry) => entry.edit);

  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index].start < ordered[index - 1].end) return null;
  }

  let result = content;
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const edit = ordered[index];
    result = result.slice(0, edit.start) + edit.newText + result.slice(edit.end);
  }
  return result;
}
