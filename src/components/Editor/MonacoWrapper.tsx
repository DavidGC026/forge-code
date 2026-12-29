import NotebookEditor from './notebook/NotebookEditor';
import { useCallback, useEffect, useRef, useState } from 'react';
import Editor, { type OnMount, type BeforeMount } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { useStore } from '../../store';
import { WebviewSurface } from '../Extensions/WebviewSurface';
import { useDebug } from '../../extensions/debug';
import { attachCoverageMarks } from '../../extensions/coverageMarks';
import { attachDebugMarks } from '../../extensions/debugMarks';
import { renames } from '../../extensions/language/rename';
import { lspClient, getLspLanguageId, pathToFileUri } from '../../lsp/client';
import { documentSyncService, attachMonaco as attachExtensionMonaco, isThemeAvailable } from '../../extensions/registry';
import { runEditorAIAction, type EditorAIActionKind } from '../../ai/quickActions';
import { defineForgeTheme } from './forgeTheme';
import { useEditorSync } from './useEditorSync';
import WelcomeScreen from '../WelcomeScreen';
import ImageViewer from '../ImageViewer';
import GitDiffEditor from '../GitDiffEditor';
import ExtensionDetailView from '../ExtensionDetailView';

function modelUri(filePath: string) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(filePath) ? filePath : pathToFileUri(filePath);
}

export default function MonacoWrapper() {
  const canDebug = useDebug(s => s.view.available);
  const openTabs = useStore((s) => s.openTabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const updateTabContent = useStore((s) => s.updateTabContent);
  const setCursorPosition = useStore((s) => s.setCursorPosition);
  const editorFontSize = useStore((s) => s.editorFontSize);
  const activeTheme = useStore((s) => s.activeTheme);
  const linkedEditing = useStore(s => s.linkedEditing);
  const inlayHints = useStore(s => s.inlayHints);
  const formatOnType = useStore(s => s.formatOnType);
  const wordWrap = useStore((s) => s.wordWrap);
  const minimapEnabled = useStore((s) => s.minimapEnabled);
  const tabSize = useStore((s) => s.tabSize);
  const registerFormatActiveDocument = useStore((s) => s.registerFormatActiveDocument);
  const pendingEditorReveal = useStore((s) => s.pendingEditorReveal);
  const clearPendingEditorReveal = useStore((s) => s.clearPendingEditorReveal);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const [mounted, setMounted] = useState<{ editor: editor.IStandaloneCodeEditor; file: string }>();

  const { selectionsRef, publishEditorLayout } = useEditorSync(editorRef);

  const activeTab = openTabs.find((t) => t.id === activeTabId);
  const activeTabRef = useRef(activeTab);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const handleBeforeMount: BeforeMount = useCallback((monaco) => {
    defineForgeTheme(monaco);

    // Register themes/snippets contributed by installed VSIX extensions.
    // If the extension list was fetched before Monaco loaded, this replays it.
    try {
      attachExtensionMonaco(monaco);
    } catch (err) {
      console.warn('[forge] extension registry attach failed:', (err as Error)?.message);
    }

    // ── Disable Monaco's built-in TS/JS semantic diagnostics ──────────
    // Monaco ships a bundled TypeScript service that doesn't know about
    // the user's tsconfig, node_modules or types-installed packages.
    // typescript-language-server (running in the Electron main process)
    // gives us accurate, project-aware diagnostics; we plumb those in
    // via lspClient.applyDiagnostics() instead. Syntax validation is
    // kept ON because Monaco's parser also tokens cheap stuff (mismatched
    // braces, stray characters) we want to highlight regardless.
    try {
      monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
        noSemanticValidation: true,
        noSyntaxValidation: false,
      });
      monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
        noSemanticValidation: true,
        noSyntaxValidation: false,
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.debug('[forge] Monaco TS diagnostics setup skipped:', (err as Error)?.message);
    }

    // Wire the LSP client into Monaco. attachMonaco is idempotent — it
    // registers the providers and the diagnostics listener exactly once.
    try {
      lspClient.attachMonaco(monaco);
    } catch (err) {
      console.warn('[forge] LSP attach failed:', (err as Error)?.message);
    }
  }, []);

  const handleMount: OnMount = useCallback((editor, monaco) => {
    if (!activeTabRef.current?.virtual && !activeTabRef.current?.mounted) {
      attachDebugMarks(editor, monaco);
      attachCoverageMarks(editor, monaco);
    }
    editorRef.current = editor;
    if (!activeTabRef.current?.virtual && !activeTabRef.current?.mounted) renames.attach(editor);
    if (activeTabRef.current) setMounted({ editor, file: activeTabRef.current.path });
    editor.onDidDispose(() => {
      if (editorRef.current !== editor) return;
      editorRef.current = null;
      registerFormatActiveDocument(null);
      useStore.getState().registerRunEditorAction(null);
    });
    editor.focus();

    registerFormatActiveDocument(activeTabRef.current?.virtual || activeTabRef.current?.mounted ? null : async () => {
      const action = editor.getAction('editor.action.formatDocument');
      if (action) await action.run();
    });

    useStore.getState().registerRunEditorAction(async (actionId: string) => {
      editor.focus();
      const action = actionId === 'editor.action.rename'
        ? editor.getAction('forge.action.rename') ?? editor.getAction(actionId)
        : editor.getAction(actionId);
      if (action) await action.run();
      else if (['editor.action.revealDefinition', 'editor.action.goToReferences', 'editor.action.revealDeclaration',
        'editor.action.goToImplementation', 'editor.action.goToTypeDefinition'].includes(actionId)) {
        // Monaco registers these as commands instead of standalone actions.
        editor.trigger('forge.palette', actionId, null);
      }
    });

    // ── AI quick actions (context menu) ───────────────────────────────
    // Operate on the selection, or the whole file when nothing is selected.
    const runAIAction = (kind: EditorAIActionKind) => {
      const tab = activeTabRef.current;
      const model = editor.getModel();
      if (!tab || tab.virtual || tab.mounted || tab.imageDataUrl || !model) return;

      const selection = editor.getSelection();
      const hasSelection = Boolean(selection && !selection.isEmpty());
      const code = hasSelection && selection ? model.getValueInRange(selection) : model.getValue();

      const ws = useStore.getState().workspacePath;
      const norm = tab.path.replace(/\\/g, '/');
      const wsNorm = ws ? ws.replace(/\\/g, '/') : '';
      const relPath =
        wsNorm && norm.startsWith(wsNorm + '/') ? norm.slice(wsNorm.length + 1) : tab.name;

      void runEditorAIAction(
        kind,
        {
          relPath,
          language: tab.language || 'plaintext',
          code,
          wholeFile: !hasSelection,
          startLine: selection?.startLineNumber,
          endLine: selection?.endLineNumber,
        },
        tab.path,
      );
    };

    const aiActions: { id: string; label: string; kind: EditorAIActionKind; order: number }[] = [
      { id: 'forge-ai-explain', label: 'IA: Explicar selección', kind: 'explain', order: 1 },
      { id: 'forge-ai-refactor', label: 'IA: Refactorizar selección', kind: 'refactor', order: 2 },
      { id: 'forge-ai-document', label: 'IA: Documentar selección', kind: 'document', order: 3 },
      { id: 'forge-ai-fix', label: 'IA: Corregir con diagnósticos', kind: 'fix', order: 4 },
    ];
    for (const a of aiActions) {
      editor.addAction({
        id: a.id,
        label: a.label,
        contextMenuGroupId: '0_forge_ai',
        contextMenuOrder: a.order,
        run: () => runAIAction(a.kind),
      });
    }

    editor.onDidChangeCursorPosition((e) => {
      setCursorPosition({
        line: e.position.lineNumber,
        column: e.position.column,
      });
    });

    editor.onDidChangeCursorSelection((e) => {
      const tab = activeTabRef.current;
      const model = editor.getModel();
      // Extensions read the caret too. Monaco is 1-based and the VS Code API
      // is 0-based; converting here keeps that off every consumer.
      if (tab?.path) {
        selectionsRef.current[tab.path] = editor.getSelections()?.map((sel) => ({
          anchorLine: sel.selectionStartLineNumber - 1,
          anchorCharacter: sel.selectionStartColumn - 1,
          activeLine: sel.positionLineNumber - 1,
          activeCharacter: sel.positionColumn - 1,
        })) ?? [];
        publishEditorLayout();
      }
      if (!tab || tab.virtual || tab.mounted || tab.imageDataUrl || !model) {
        window.electronAPI?.claudeIde?.updateSelection(null);
        return;
      }

      const selection = e.selection;
      const text = model.getValueInRange(selection);
      window.electronAPI?.claudeIde?.updateSelection({
        text,
        filePath: tab.path,
        fileUrl: modelUri(tab.path),
        selection: {
          start: {
            line: selection.startLineNumber - 1,
            character: selection.startColumn - 1,
          },
          end: {
            line: selection.endLineNumber - 1,
            character: selection.endColumn - 1,
          },
          isEmpty: selection.isEmpty(),
        },
      });
    });
  }, [setCursorPosition, registerFormatActiveDocument]);

  useEffect(() => {
    return () => {
      registerFormatActiveDocument(null);
      useStore.getState().registerRunEditorAction(null);
    };
  }, [registerFormatActiveDocument]);

  useEffect(() => {
    editorRef.current?.updateOptions({ fontSize: editorFontSize });
  }, [editorFontSize]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      formatOnType,
      linkedEditing,
      inlayHints: { enabled: inlayHints ? 'on' : 'off' },
      wordWrap: wordWrap ? 'on' : 'off',
      minimap: { enabled: minimapEnabled },
      tabSize,
    });
  }, [formatOnType, linkedEditing, inlayHints, wordWrap, minimapEnabled, tabSize]);

  useEffect(() => {
    // Changing the key remounts Monaco asynchronously. A stale editor ref
    // must never consume the destination tab's reveal request.
    if (!mounted || !activeTab || !pendingEditorReveal) return;
    const { editor, file } = mounted;
    if (file !== activeTab.path || file !== pendingEditorReveal.filePath ||
        editorRef.current !== editor || !editor.getModel()) return;
    if (pendingEditorReveal.selection) {
      editor.setSelection(pendingEditorReveal.selection);
      editor.revealRangeInCenter(pendingEditorReveal.selection);
      editor.focus();
    }
    clearPendingEditorReveal(pendingEditorReveal.id);
  }, [activeTab, mounted, pendingEditorReveal, clearPendingEditorReveal]);

  useEffect(() => {
    if (!activeTab || activeTab.virtual || activeTab.mounted || activeTab.imageDataUrl || activeTab.notebook || activeTab.webview) {
      window.electronAPI?.claudeIde?.updateSelection(null);
    }
  }, [activeTab]);

  const handleChange = useCallback(
    (value: string | undefined) => {
      if (activeTabId && value !== undefined) {
        const tab = activeTab;
        // Image tabs are read-only previews; ignore any spurious change
        // event Monaco might fire while we're mounted alongside them.
        if (tab?.imageDataUrl || tab?.virtual || (tab?.mounted && !tab.mounted.writable)) return;

        // ── Agent streaming guard ─────────────────────────────────────
        // While the AI agent is streaming chunks into this file's buffer
        // (via `agentStreamAppendTab`) the React `value` prop changes on
        // every chunk. @monaco-editor/react does flag those as external
        // edits, but in practice a `controlled-component` race can still
        // make Monaco fire `onChange` with a STALE editor value just
        // after the next chunk lands in the store — which would clobber
        // the streamed content with the previous frame and ultimately
        // cause `agentStreamFinalizeTab` to persist OLD content to disk.
        //
        // We read the latest state via `getState()` so the callback's
        // dependency array stays narrow (no re-creation on every chunk).
        const streamingPaths = useStore.getState().agentStreamingPaths;
        if (tab && streamingPaths.has(tab.path)) {
          return;
        }

        updateTabContent(activeTabId, value);
        // Notify the LSP about the change (no-op for non-TS/JS files).
        if (tab && !tab.mounted && getLspLanguageId(tab.path)) {
          lspClient.changeDocument(tab.path, value);
        }
        // Extensions see every buffer, debounced by the sync service.
        if (tab?.path) documentSyncService.change(tab.path, value);
      }
    },
    [activeTabId, updateTabContent, activeTab]
  );

  if (!activeTab) return <WelcomeScreen />;
  const readOnly = !!activeTab.virtual || !!activeTab.mounted && !activeTab.mounted.writable;

  if (activeTab.notebook) return <NotebookEditor key={activeTab.id} tab={activeTab} model={activeTab.notebook} />;
  if (activeTab.custom) return <WebviewSurface key={activeTab.custom.key} panel={activeTab.custom} textTab={activeTab} />;
  if (activeTab.webview) return <WebviewSurface key={activeTab.id} panel={activeTab.webview} />;

  if (activeTab.gitDiff) {
    return <GitDiffEditor tab={activeTab} />;
  }

  // Extension-detail tabs render a marketplace page (icon, stats, README)
  // instead of a Monaco text editor.
  if (activeTab.extension) {
    return <ExtensionDetailView key={activeTab.id} extension={activeTab.extension} />;
  }

  // Image tabs are rendered as a non-editable preview instead of being
  // forced through Monaco (which would otherwise show garbled binary text
  // for PNG/JPG/etc.).
  if (activeTab.imageDataUrl) {
    return (
      <ImageViewer
        key={activeTab.id}
        fileName={activeTab.name}
        dataUrl={activeTab.imageDataUrl}
        fileSize={activeTab.fileSize}
      />
    );
  }

  return (
    <div className="w-full h-full bg-forge-editor">
      <Editor
        key={activeTab.id}
        // path becomes part of the Monaco model URI so completion / hover
        // providers can identify which file the request is for.
        path={activeTab.virtual || activeTab.mounted ? activeTab.path : modelUri(activeTab.path)}
        language={activeTab.language}
        value={activeTab.content}
        theme={isThemeAvailable(activeTheme) ? activeTheme : 'forge-dark'}
        beforeMount={handleBeforeMount}
        onChange={handleChange}
        onMount={handleMount}
        options={{
          fontSize: editorFontSize,
          fontFamily: "'Cascadia Code', 'Fira Code', 'JetBrains Mono', Consolas, 'Courier New', monospace",
          fontLigatures: true,
          minimap: { enabled: minimapEnabled },
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          cursorBlinking: 'smooth',
          cursorSmoothCaretAnimation: 'on',
          renderLineHighlight: 'all',
          'semanticHighlighting.enabled': true,
          formatOnType,
          linkedEditing,
          inlayHints: { enabled: inlayHints ? 'on' : 'off' },
          wordWrap: wordWrap ? 'on' : 'off',
          lineNumbers: 'on',
          glyphMargin: canDebug && !activeTab.virtual && !activeTab.mounted,
          readOnly,
          ...(readOnly && { readOnlyMessage: { value: 'Este documento procede de una extensión y es de solo lectura.' } }),
          folding: true,
          bracketPairColorization: { enabled: true },
          automaticLayout: true,
          tabSize,
          padding: { top: 8 },
          suggest: {
            showWords: true,
            showSnippets: true,
          },
        }}
      />
    </div>
  );
}

