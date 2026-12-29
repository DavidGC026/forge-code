/** Tracks live TS/JS buffers. Electron owns the server process and the
 * JSON-RPC transport. Providers only consume replies for their snapshot. */
import type * as MonacoNS from 'monaco-editor';
import { pathToFileUri, nativeFilePath } from '../../electron/contracts/lsp.ts';
import { convertHover, readSymbols, diagnosticsToMarkers, type OutlineSymbol } from './responses.ts';
import { NativeCompletions } from './completions.ts';
import type { LspPublishDiagnosticsParams, Problem } from '../types';

export { pathToFileUri, type OutlineSymbol };

type Monaco = typeof MonacoNS;
type ProblemsHandler = (filePath: string, problems: Problem[]) => void;

// ── Path / URI helpers ───────────────────────────────────────────────────

/** Map a file path to the LSP `languageId`. Returns null for paths the
 *  TypeScript language server doesn't care about — callers should skip
 *  LSP traffic for those. */
export function getLspLanguageId(
  filePath: string
): 'typescript' | 'typescriptreact' | 'javascript' | 'javascriptreact' | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'typescriptreact';
  if (lower.endsWith('.ts') && !lower.endsWith('.d.ts')) return 'typescript';
  if (lower.endsWith('.d.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'javascriptreact';
  if (
    lower.endsWith('.js') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.cjs')
  )
    return 'javascript';
  return null;
}

// ── Client implementation ────────────────────────────────────────────────

type OpenDoc = {
  uri: string;
  version: number;
  languageId: string;
  /** Pending change-debounce timer. */
  pendingTimer: number | null;
  /** Most recent text we've been asked to send. */
  pendingText: string | null;
};

class LspClient {
  private monaco: Monaco | null = null;
  private attached = false;
  private workspaceStarted = false;
  private starting: Promise<boolean> | null = null;
  private readonly queued = new Map<string, string>();
  private openDocs = new Map<string, OpenDoc>(); // key = uri
  private diagnosticsDispose: { dispose: () => void } | null = null;
  // Tracks which models have markers from us so we can clear them all
  // wholesale on workspace stop.
  private markedUris = new Set<string>();
  private problemsHandler: ProblemsHandler | null = null;

  // ── Lifecycle ──────────────────────────────────────────────────────────

  /** Wire Monaco up: register providers + start listening for diagnostics.
   *  Idempotent. */
  attachMonaco(monaco: Monaco): void {
    if (this.attached && this.monaco === monaco) return;
    this.monaco = monaco;
    this.attached = true;

    // Completion provider — register for both 'typescript' and 'javascript'
    // Monaco language ids. Monaco maps .tsx → typescript and .jsx → javascript,
    // so this covers all four real-world extensions.
    const completions = new NativeCompletions();
    const completionProvider: MonacoNS.languages.CompletionItemProvider = {
      triggerCharacters: ['.', '"', "'", '`', '/', '@', '<', '#', ' '],
      provideCompletionItems: (model, position, context, token) =>
        this.provideCompletions(model, position, context, token, completions),
      resolveCompletionItem: (item, token) => completions.resolve(item, token),
    };
    const hoverProvider: MonacoNS.languages.HoverProvider = {
      provideHover: (model, position, token) => this.provideHover(model, position, token),
    };

    monaco.languages.registerCompletionItemProvider('typescript', completionProvider);
    monaco.languages.registerCompletionItemProvider('javascript', completionProvider);
    monaco.languages.registerHoverProvider('typescript', hoverProvider);
    monaco.languages.registerHoverProvider('javascript', hoverProvider);

    // Listen for diagnostics.
    if (this.diagnosticsDispose) {
      try {
        this.diagnosticsDispose.dispose();
      } catch {
        /* noop */
      }
    }
    this.diagnosticsDispose = window.electronAPI.lsp.onDiagnostics(
      (params: LspPublishDiagnosticsParams) => this.applyDiagnostics(params)
    );
  }

  /** Tell the main process to spawn the language server for `workspacePath`.
   *  Resets all per-document tracking. */
  async startWorkspace(workspacePath: string): Promise<void> {
    if (!workspacePath) return;
    this.resetDocState();
    this.clearAllMarkers();
    this.workspaceStarted = false;
    this.queued.clear();
    // Opening a tab can beat the initialize response. Replay only live
    // buffers from this generation, with the last text typed during startup.
    const starting = window.electronAPI.lsp.start(workspacePath);
    this.starting = starting;
    try {
      const running = await starting;
      if (this.starting !== starting) return;
      this.workspaceStarted = running;
      if (running) {
        for (const [file, text] of this.queued) this.openDocument(file, text);
      }
    } catch (err) {
      console.warn('[forge:lsp] start failed:', (err as Error)?.message);
    } finally {
      if (this.starting === starting) {
        this.starting = null;
        this.queued.clear();
      }
    }
  }

  /** Stop the language server and clear all markers / doc state. */
  async stopWorkspace(): Promise<void> {
    this.starting = null;
    this.queued.clear();
    this.workspaceStarted = false;
    this.resetDocState();
    this.clearAllMarkers();
    try {
      await window.electronAPI.lsp.stop();
    } catch (err) {
      console.debug('[forge:lsp] stop failed:', (err as Error)?.message);
    }
  }

  setProblemsHandler(handler: ProblemsHandler | null): void {
    this.problemsHandler = handler;
  }

  // ── Document lifecycle ─────────────────────────────────────────────────

  /** Send textDocument/didOpen for a file. No-op for non-TS/JS paths. */
  openDocument(filePath: string, text: string): void {
    if (!this.workspaceStarted) {
      if (this.starting && getLspLanguageId(filePath)) this.queued.set(filePath, text);
      return;
    }
    const languageId = getLspLanguageId(filePath);
    if (!languageId) return;
    const uri = pathToFileUri(filePath);

    const existing = this.openDocs.get(uri);
    if (existing) {
      // Already open — treat as a re-sync via didChange.
      this.sendChange(existing, text);
      return;
    }

    const doc: OpenDoc = {
      uri,
      version: 1,
      languageId,
      pendingTimer: null,
      pendingText: null,
    };
    this.openDocs.set(uri, doc);
    window.electronAPI.lsp.notification('textDocument/didOpen', {
      textDocument: { uri, languageId, version: doc.version, text },
    });
  }

  /** Debounced textDocument/didChange. */
  changeDocument(filePath: string, text: string): void {
    if (!this.workspaceStarted) {
      if (this.starting && getLspLanguageId(filePath)) this.queued.set(filePath, text);
      return;
    }
    if (!getLspLanguageId(filePath)) return;
    const uri = pathToFileUri(filePath);
    const doc = this.openDocs.get(uri);
    if (!doc) {
      // Not opened yet — auto-open with the current text instead.
      this.openDocument(filePath, text);
      return;
    }
    doc.pendingText = text;
    if (doc.pendingTimer !== null) {
      window.clearTimeout(doc.pendingTimer);
    }
    doc.pendingTimer = window.setTimeout(() => {
      doc.pendingTimer = null;
      if (doc.pendingText === null) return;
      this.sendChange(doc, doc.pendingText);
    }, 150);
  }

  private sendChange(doc: OpenDoc, text: string): void {
    if (doc.pendingTimer !== null) window.clearTimeout(doc.pendingTimer);
    doc.pendingTimer = null;
    doc.pendingText = null;
    doc.version += 1;
    window.electronAPI.lsp.notification('textDocument/didChange', {
      textDocument: { uri: doc.uri, version: doc.version },
      contentChanges: [{ text }],
    });
  }

  /** Send textDocument/didClose. */
  closeDocument(filePath: string): void {
    this.queued.delete(filePath);
    if (!this.workspaceStarted) return;
    const uri = pathToFileUri(filePath);
    const doc = this.openDocs.get(uri);
    if (!doc) return;
    if (doc.pendingTimer !== null) {
      window.clearTimeout(doc.pendingTimer);
    }
    this.openDocs.delete(uri);
    window.electronAPI.lsp.notification('textDocument/didClose', {
      textDocument: { uri },
    });
    // Clear any markers left over for this file.
    this.clearMarkersForUri(uri);
    this.problemsHandler?.(filePath, []);
  }

  // ── Providers ──────────────────────────────────────────────────────────

  private modelToFileUri(model: MonacoNS.editor.ITextModel): string | null {
    const path = nativeFilePath(model.uri.toString());
    return path && model.uri.scheme === 'file' ? pathToFileUri(path) : null;
  }

  /** Tie a response to both the LSP session and the editor buffer. Reopening
   * the same URI can produce a different model with the same version number. */
  private async snapshot(uri: string, model?: MonacoNS.editor.ITextModel) {
    const doc = this.openDocs.get(uri);
    if (!doc) return;
    const revision = model?.getVersionId();
    await this.flushPendingForUri(uri);
    const version = doc.version;
    const current = () => this.workspaceStarted && this.openDocs.get(uri) === doc && doc.pendingText === null
      && doc.version === version && (!model || (!model.isDisposed() && model.getVersionId() === revision));
    return current() ? current : undefined;
  }

  private async provideCompletions(
    model: MonacoNS.editor.ITextModel, position: MonacoNS.Position, context: MonacoNS.languages.CompletionContext,
    token: MonacoNS.CancellationToken, completions: NativeCompletions,
  ): Promise<MonacoNS.languages.CompletionList | undefined> {
    const monaco = this.monaco;
    const uri = this.modelToFileUri(model);
    if (!uri || !monaco || token.isCancellationRequested) return;
    const current = await this.snapshot(uri, model);
    if (!current || token.isCancellationRequested) return;
    try {
      const result = await window.electronAPI.lsp.request('textDocument/completion', {
        textDocument: { uri },
        position: { line: position.lineNumber - 1, character: position.column - 1 },
        context: { triggerKind: context.triggerKind + 1, triggerCharacter: context.triggerCharacter },
      });
      if (!current() || token.isCancellationRequested) return;
      const list = completions.read(monaco, model, position, result, current);
      if (!list) return;
      await completions.prepare(list, model.getWordUntilPosition(position).word, token);
      if (current() && !token.isCancellationRequested) return list;
    } catch (err) {
      console.debug('[forge:lsp] completion request failed:', (err as Error)?.message);
    }
  }

  private async provideHover(
    model: MonacoNS.editor.ITextModel, position: MonacoNS.Position, token: MonacoNS.CancellationToken,
  ): Promise<MonacoNS.languages.Hover | undefined> {
    const uri = this.modelToFileUri(model);
    if (!uri || token.isCancellationRequested) return;
    const current = await this.snapshot(uri, model);
    if (!current || token.isCancellationRequested) return;
    try {
      const result = await window.electronAPI.lsp.request('textDocument/hover', {
        textDocument: { uri },
        position: { line: position.lineNumber - 1, character: position.column - 1 },
      });
      if (current() && !token.isCancellationRequested) return convertHover(result);
    } catch (err) {
      console.debug('[forge:lsp] hover request failed:', (err as Error)?.message);
    }
  }

  // ── Diagnostics ────────────────────────────────────────────────────────

  private applyDiagnostics(params: LspPublishDiagnosticsParams): void {
    const filePath = nativeFilePath(params.uri);
    if (!filePath) return;
    const uri = pathToFileUri(filePath);
    const doc = this.openDocs.get(uri);
    if (!doc || doc.pendingText !== null || (params.version !== undefined && doc.version !== params.version)) return;
    const problems: Problem[] = params.diagnostics.map((d) => ({
      filePath,
      message: d.message || '',
      severity: d.severity || 1,
      source: d.source || 'typescript',
      code:
        typeof d.code === 'number' || typeof d.code === 'string'
          ? String(d.code)
          : undefined,
      startLine: (d.range?.start?.line ?? 0) + 1,
      startColumn: (d.range?.start?.character ?? 0) + 1,
      endLine: (d.range?.end?.line ?? 0) + 1,
      endColumn: (d.range?.end?.character ?? 0) + 1,
    }));
    this.problemsHandler?.(filePath, problems);

    if (!this.monaco) return;
    const monaco = this.monaco;
    const model = this.findModelForUri(uri);
    if (!model) return;
    const markers = diagnosticsToMarkers(monaco, params.diagnostics);
    monaco.editor.setModelMarkers(model, 'lsp', markers);
    if (markers.length > 0) this.markedUris.add(uri);
    else this.markedUris.delete(uri);
  }

  private findModelForUri(uri: string): MonacoNS.editor.ITextModel | null {
    if (!this.monaco) return null;
    const models = this.monaco.editor.getModels();
    for (const m of models) {
      const mu = this.modelToFileUri(m);
      if (mu === uri) return m;
    }
    return null;
  }

  private clearMarkersForUri(uri: string): void {
    if (!this.monaco) return;
    const model = this.findModelForUri(uri);
    if (model) this.monaco.editor.setModelMarkers(model, 'lsp', []);
    this.markedUris.delete(uri);
  }

  private clearAllMarkers(): void {
    if (!this.monaco) return;
    for (const uri of Array.from(this.markedUris)) {
      const model = this.findModelForUri(uri);
      if (model) this.monaco.editor.setModelMarkers(model, 'lsp', []);
    }
    this.markedUris.clear();
  }

  // ── Internals ──────────────────────────────────────────────────────────

  private async flushPendingForUri(uri: string): Promise<void> {
    const doc = this.openDocs.get(uri);
    if (!doc || doc.pendingTimer === null || doc.pendingText === null) return;
    this.sendChange(doc, doc.pendingText);
    // Give the server a tick to ingest the change before we follow up with a
    // completion/hover request.
    await new Promise((r) => setTimeout(r, 0));
  }

  /** Fetch document symbols for outline navigation. Returns [] on failure. */
  async fetchDocumentSymbols(filePath: string): Promise<OutlineSymbol[]> {
    if (!getLspLanguageId(filePath) || !window.electronAPI?.lsp) return [];
    const uri = pathToFileUri(filePath);
    try {
      if (this.starting) await this.starting;
      if (!this.workspaceStarted || !this.openDocs.has(uri)) return [];
      const current = await this.snapshot(uri);
      if (!current) return [];
      const result = await window.electronAPI.lsp.request('textDocument/documentSymbol', {
        textDocument: { uri },
      });
      return current() ? readSymbols(result, uri) : [];
    } catch {
      return [];
    }
  }

  private resetDocState(): void {
    for (const doc of this.openDocs.values()) {
      const path = nativeFilePath(doc.uri);
      if (path) this.problemsHandler?.(path, []);
      if (doc.pendingTimer !== null) {
        try {
          window.clearTimeout(doc.pendingTimer);
        } catch {
          /* noop */
        }
      }
    }
    this.openDocs.clear();
  }
}

export const lspClient = new LspClient();
