import NotebookEditor from './notebook/NotebookEditor';
import { useCallback, useEffect, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type { editor, Position } from 'monaco-editor';
import { useStore } from '../../store';
import type { EditorGroup } from '../../store/utils/editorGroups';
import { WebviewSurface } from '../Extensions/WebviewSurface';
import { useDebug } from '../../extensions/debug';
import { attachCoverageMarks } from '../../extensions/coverageMarks';
import { attachDebugMarks } from '../../extensions/debugMarks';
import { pastes } from '../../extensions/language/paste';
import { renames } from '../../extensions/language/rename';
import { lspClient, getLspLanguageId } from '../../lsp/client';
import { documentSyncService, isThemeAvailable } from '../../extensions/registry';
import { addAIActions, modelUri, runAction, setupMonaco, shareSelection } from './setupMonaco';
import EditorSubmenu from './EditorSubmenu';
import type { EditorViews } from './editorViews';
import type { EditorSync } from './useEditorSync';
import WelcomeScreen from '../WelcomeScreen';
import ImageViewer from '../ImageViewer';
import GitDiffEditor from '../GitDiffEditor';
import ExtensionDetailView from '../ExtensionDetailView';

type Instance = editor.IStandaloneCodeEditor;
type Props = { group: EditorGroup; focused: boolean; views: EditorViews; sync: EditorSync };

/** What one group shows: Monaco, or the view its active tab asks for. */
export default function MonacoWrapper({ group, focused, views, sync }: Props) {
  const canDebug = useDebug(s => s.view.available);
  const activeTab = useStore((s) => s.openTabs.find((t) => t.id === group.active));
  const focusedPath = useStore((s) => s.openTabs.find((t) => t.id === s.activeTabId)?.path);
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
  const registerRunEditorAction = useStore((s) => s.registerRunEditorAction);
  const pendingEditorReveal = useStore((s) => s.pendingEditorReveal);
  const clearPendingEditorReveal = useStore((s) => s.clearPendingEditorReveal);
  const editorRef = useRef<Instance | null>(null);
  const [mounted, setMounted] = useState<{ editor: Instance; file: string; formats: boolean }>();
  const { selectionsRef, publishEditorLayout } = sync;

  // Both groups may show the same file. Its caret and reveal requests belong
  // to the focused one, or to whichever shows it when that one does not.
  const leading = focused || focusedPath !== activeTab?.path;
  // Monaco keeps the callbacks of the render which mounted it.
  const live = useRef({ tab: activeTab, focused, leading });
  live.current = { tab: activeTab, focused, leading };

  const recordSelections = useCallback((instance: Instance) => {
    const { tab, leading } = live.current;
    if (!tab?.path || !leading) return;
    // Extensions read the caret too. Monaco is 1-based and the VS Code API
    // is 0-based; converting here keeps that off every consumer.
    selectionsRef.current[tab.path] = instance.getSelections()?.map((sel) => ({
      anchorLine: sel.selectionStartLineNumber - 1,
      anchorCharacter: sel.selectionStartColumn - 1,
      activeLine: sel.positionLineNumber - 1,
      activeCharacter: sel.positionColumn - 1,
    })) ?? [];
    publishEditorLayout();
  }, [publishEditorLayout, selectionsRef]);

  const handleMount: OnMount = useCallback((editor, monaco) => {
    const { tab } = live.current;
    const workspaceFile = !tab?.virtual && !tab?.mounted;
    if (workspaceFile) {
      attachDebugMarks(editor, monaco);
      attachCoverageMarks(editor, monaco);
      renames.attach(editor);
      pastes.attach(editor);
    }
    // A second view of a file starts where the first one is.
    const twin = tab && views.showing(tab.path, editor);
    if (twin) editor.restoreViewState(twin.saveViewState());
    editorRef.current = editor;
    views.set(group.id, editor);
    if (tab) setMounted({ editor, file: tab.path, formats: workspaceFile });

    let model = editor.getModel();
    editor.onDidChangeModel(() => { model = editor.getModel() ?? model; });
    editor.onDidDispose(() => {
      // The component keeps the model alive because the other group may be
      // showing it. The last editor to leave takes it away.
      if (model && !model.isDisposed() && !monaco.editor.getEditors().some((item: Instance) => item.getModel() === model)) model.dispose();
      views.remove(group.id, editor);
      if (editorRef.current === editor) editorRef.current = null;
      setMounted((current) => current?.editor === editor ? undefined : current);
    });

    // The reveal is applied after mounting, so it still says who has the keyboard.
    const reveal = useStore.getState().pendingEditorReveal;
    if (live.current.focused && (!reveal?.preserveFocus || reveal.filePath !== tab?.path)) editor.focus();

    addAIActions(editor, () => live.current.tab);
    editor.onDidChangeModelOptions(publishEditorLayout);
    publishEditorLayout();
    editor.onDidChangeCursorPosition(({ position }) => {
      if (live.current.focused) setCursorPosition({ line: position.lineNumber, column: position.column });
    });
    editor.onDidChangeCursorSelection(({ selection }) => {
      recordSelections(editor);
      if (live.current.focused) shareSelection(editor, live.current.tab, selection);
    });
  }, [group.id, views, publishEditorLayout, recordSelections, setCursorPosition]);

  // Commands, the status bar and the extensions follow the focused group.
  useEffect(() => {
    if (!focused || !mounted) return;
    const { editor, formats } = mounted;
    registerFormatActiveDocument(formats ? async () => {
      await editor.getAction('editor.action.formatDocument')?.run();
    } : null);
    registerRunEditorAction((actionId: string) => runAction(editor, actionId));
    // Mounting emits no cursor event. Without this, the position of the previous tab stays in use.
    const cursor: Position | null = editor.getPosition();
    if (cursor) setCursorPosition({ line: cursor.lineNumber, column: cursor.column });
    recordSelections(editor);
    shareSelection(editor, live.current.tab, editor.getSelection());
    return () => {
      registerFormatActiveDocument(null);
      registerRunEditorAction(null);
    };
  }, [focused, mounted, recordSelections, registerFormatActiveDocument, registerRunEditorAction, setCursorPosition]);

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
    if (!leading || !mounted || !activeTab || !pendingEditorReveal) return;
    const { editor, file } = mounted;
    if (file !== activeTab.path || file !== pendingEditorReveal.filePath ||
        editorRef.current !== editor || !editor.getModel()) return;
    if (pendingEditorReveal.selection) {
      editor.setSelection(pendingEditorReveal.selection);
      editor.revealRangeInCenter(pendingEditorReveal.selection);
      if (!pendingEditorReveal.preserveFocus) editor.focus();
    }
    clearPendingEditorReveal(pendingEditorReveal.id);
  }, [activeTab, leading, mounted, pendingEditorReveal, clearPendingEditorReveal]);

  useEffect(() => {
    if (!focused) return;
    if (!activeTab || activeTab.virtual || activeTab.mounted || activeTab.imageDataUrl || activeTab.notebook || activeTab.webview) {
      window.electronAPI?.claudeIde?.updateSelection(null);
    }
  }, [activeTab, focused]);

  const handleChange = useCallback((value: string | undefined) => {
    const { tab } = live.current;
    if (!tab || value === undefined) return;
    // Image tabs are read-only previews; ignore any spurious change
    // event Monaco might fire while we're mounted alongside them.
    if (tab.imageDataUrl || tab.virtual || (tab.mounted && !tab.mounted.writable)) return;
    // Both groups hear about an edit to a file they share. Once is enough.
    if (useStore.getState().openTabs.find((item) => item.id === tab.id)?.content === value) return;

    updateTabContent(tab.id, value);
    // Notify the LSP about the change (no-op for non-TS/JS files).
    if (!tab.mounted && getLspLanguageId(tab.path)) lspClient.changeDocument(tab.path, value);
    // Extensions see every buffer, debounced by the sync service.
    if (tab.path) documentSyncService.change(tab.path, value);
  }, [updateTabContent]);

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
      {focused && <EditorSubmenu current={editorRef} file={activeTab.path}/>}
      <Editor
        key={activeTab.id}
        // path becomes part of the Monaco model URI so completion / hover
        // providers can identify which file the request is for.
        path={activeTab.virtual || activeTab.mounted ? activeTab.path : modelUri(activeTab.path)}
        language={activeTab.language}
        value={activeTab.content}
        theme={isThemeAvailable(activeTheme) ? activeTheme : 'forge-dark'}
        beforeMount={setupMonaco}
        keepCurrentModel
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

