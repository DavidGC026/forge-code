import { useCallback, useEffect, useRef } from 'react';
import type { EditorViews } from './editorViews';
import { columnTarget } from '../../store/utils/editorGroups';
import { virtualTabs } from '../../extensions/virtualDocuments';
import { useStore } from '../../store';
import { lspClient, getLspLanguageId } from '../../lsp/client';
import { documentSyncService, editorSyncService } from '../../extensions/registry';
import { applyEditsToText, buildEditorLayout, withPanelTabs } from '../../extensions/documentSync';

export type EditorSync = ReturnType<typeof useEditorSync>;

/** Preserve the editor and extension document lifecycle independently of
 *  chrome. One instance serves both groups: documents are shared. */
export function useEditorSync(views: Pick<EditorViews, 'showing'>) {
  const openTabs = useStore((s) => s.openTabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const editorGroups = useStore((s) => s.editorGroups);
  const focusedGroup = useStore((s) => s.focusedGroup);
  const updateTabContent = useStore((s) => s.updateTabContent);
  const openFilePath = useStore((s) => s.openFilePath);
  // Track which tab paths we've sent textDocument/didOpen for, so we
  // can fire didOpen exactly once per tab and didClose when the tab
  // disappears.
  const openedTabPathsRef = useRef<Set<string>>(new Set());

  // Caret per file, for `window.activeTextEditor`. A ref, not state: it
  // changes on every keystroke and nothing in React needs to re-render.
  const selectionsRef = useRef<Record<string, {
    anchorLine: number;
    anchorCharacter: number;
    activeLine: number;
    activeCharacter: number;
  }[]>>({});
  const optionsRef = useRef<Record<string, { tabSize: number; insertSpaces: boolean; indentSize: number }>>({});
  const openTabsRef = useRef(openTabs);
  openTabsRef.current = openTabs;
  const layoutRef = useRef({ activeTabId, editorGroups, focusedGroup });
  layoutRef.current = { activeTabId, editorGroups, focusedGroup };

  /** Publishes the editor layout to the Extension Host. Dedup happens in
   *  the service, so calling it liberally is fine. */
  const publishEditorLayout = useCallback(() => {
    const tabs = openTabsRef.current.filter(
      (tab) => !tab.imageDataUrl && !tab.extension && !tab.notebook && !tab.webview && !tab.gitDiff && !tab.mounted?.disconnected && tab.path,
    );
    const { activeTabId, editorGroups, focusedGroup } = layoutRef.current;
    const active = tabs.find((tab) => tab.id === activeTabId);
    const options = optionsRef.current;
    for (const file of Object.keys(options)) if (!tabs.some(tab => tab.path === file)) delete options[file];
    for (const { path } of tabs) {
      const model = views.showing(path)?.getModel();
      if (!model) continue;
      const { tabSize, insertSpaces, indentSize } = model.getOptions();
      options[path] = { tabSize, insertSpaces, indentSize };
    }
    editorSyncService.publish(
      withPanelTabs(buildEditorLayout(tabs, active?.path ?? null, selectionsRef.current, options),
        openTabsRef.current, activeTabId, editorGroups, focusedGroup),
    );
  }, [views]);

  // ── Manage didOpen / didClose for each tab ────────────────────────────
  // Whenever the set of open tabs changes we diff against what we last
  // sent: new tabs get didOpen, removed ones get didClose. Tabs whose
  // language LSP doesn't care about (e.g. markdown, json, images) are
  // skipped.
  useEffect(() => {
    const currentPaths = new Set(openTabs.filter(t => !t.gitDiff && !t.imageDataUrl && !t.extension && !t.notebook && !t.webview).map(t => t.path));
    const previouslyOpened = openedTabPathsRef.current;

    // didOpen for newly opened tabs.
    for (const tab of openTabs) {
      if (previouslyOpened.has(tab.path)) continue;
      // Image and extension-detail tabs are never sent to the language server.
      if (tab.imageDataUrl || tab.notebook || tab.webview || tab.extension || tab.gitDiff) continue;
      if (tab.virtual || tab.mounted || !getLspLanguageId(tab.path)) continue;
      lspClient.openDocument(tab.path, tab.content);
      previouslyOpened.add(tab.path);
    }

    // didClose for tabs that have been closed.
    for (const oldPath of Array.from(previouslyOpened)) {
      if (!currentPaths.has(oldPath)) {
        lspClient.closeDocument(oldPath);
        previouslyOpened.delete(oldPath);
      }
    }

    // The Extension Host mirrors every text buffer, not just the ones a
    // language server understands: an extension may care about any file.
    // One reconciliation call covers both new and closed tabs.
    const languages = documentSyncService.syncOpenDocuments(
      openTabs
        .filter((tab) => !tab.imageDataUrl && !tab.extension && !tab.notebook && !tab.webview && !tab.gitDiff && !tab.mounted?.disconnected && tab.path)
        .map((tab) => ({
          path: tab.path,
          language: tab.language,
          content: tab.content,
          isUnsaved: tab.isUnsaved,
        })),
    );

    // Publish documents first: the host can only create editor views for
    // documents it already knows. Layout dedup would otherwise prevent a
    // dropped initial view from being repaired until the caret moved.
    if (languages.length) editorSyncService.reset();
    publishEditorLayout();
    for (const language of languages) window.electronAPI?.ext?.notifyLanguage?.(language);
  }, [openTabs, publishEditorLayout]);

  // Focus moving between tabs is an `onDidChangeActiveTextEditor` for every
  // extension listening.
  useEffect(() => {
    publishEditorLayout();
  }, [activeTabId, editorGroups, focusedGroup, publishEditorLayout]);

  // `workspace.applyEdit` on an open buffer. Monaco applies the whole set in
  // one `executeEdits`, which is what makes it a single undo step for the
  // user: an extension's refactor is taken back with one Ctrl+Z, not one per
  // touched line.
  useEffect(() => {
    const api = window.electronAPI?.ext;
    if (!api?.onApplyEdits) return;
    const subscription = api.onApplyEdits((request) => {
      let applied = false;
      try {
        const state = useStore.getState();
        const model = views.showing(request.uri)?.getModel();
        const tab = state.openTabs.find((entry) => entry.path === request.uri);
        if (!tab || tab.virtual || (tab.mounted && !tab.mounted.writable) || tab.notebook || tab.content !== request.expected || state.agentWritingPaths.has(tab.path)) {
          api.respondApplyEdits(request.id, false);
          return;
        }

        if (model && !tab.custom && state.editorGroups.some(group => group.active === tab.id)) {
          if (model.getValue() !== request.expected) {
            api.respondApplyEdits(request.id, false);
            return;
          }
          // The visible buffer: edit through Monaco so undo, decorations and
          // the caret all behave as if the user had typed it.
          model.pushStackElement();
          model.pushEditOperations(
            [],
            request.edits.map((edit) => ({
              range: {
                startLineNumber: edit.startLine + 1,
                startColumn: edit.startCharacter + 1,
                endLineNumber: edit.endLine + 1,
                endColumn: edit.endCharacter + 1,
              },
              text: edit.newText,
            })),
            () => null,
          );
          model.pushStackElement();
          updateTabContent(tab.id, model.getValue());
          applied = true;
        } else if (tab) {
          // Open but not on screen: there is no Monaco model to edit, so the
          // buffer is updated directly and stays dirty, exactly as if the
          // user had typed into it.
          const next = applyEditsToText(tab.content, request.edits);
          if (next !== null) {
            updateTabContent(tab.id, next);
            applied = true;
          }
        }
        if (applied) {
          // A command can call document.save() immediately after awaiting
          // editor.edit(). Publish this revision before acknowledging it.
          const next = useStore.getState().openTabs.find(item => item.id === tab.id);
          if (next) {
            documentSyncService.change(next.path, next.content, next.isUnsaved);
            documentSyncService.flush(next.path);
          }
        }
      } catch (err) {
        console.error('[forge:ext] no se pudieron aplicar las ediciones:', err);
        applied = false;
      }
      api.respondApplyEdits?.(request.id, applied);
    });
    return () => subscription.dispose();
  }, [updateTabContent, views]);

  useEffect(() => {
    const api = window.electronAPI?.ext;
    if (!api?.onCloseDocument) return;
    const subscription = api.onCloseDocument(({ id, uri, expected, viewColumn }) => {
      const state = useStore.getState();
      const tab = state.openTabs.find(item => item.path === uri && !item.gitDiff);
      if (!tab || tab.extension || tab.webview || tab.notebook || tab.imageDataUrl || tab.pinned ||
          tab.isUnsaved || tab.content !== expected || state.agentWritingPaths.has(uri)) {
        api.respondCloseDocument(id, false);
        return;
      }
      const group = columnTarget(viewColumn);
      void (typeof group === 'number' ? state.closeView(tab.id, group) : state.closeTab(tab.id)).then(
        closed => api.respondCloseDocument(id, closed),
        () => api.respondCloseDocument(id, false),
      );
    });
    return () => subscription.dispose();
  }, []);

  useEffect(() => {
    const api = window.electronAPI?.ext;
    if (!api?.onSaveDocument) return;
    const subscription = api.onSaveDocument(({ id, uri, expected }) => {
      const state = useStore.getState();
      const tab = state.openTabs.find(item => item.path === uri);
      if (!tab || tab.virtual || (tab.mounted && !tab.mounted.writable) || tab.notebook || tab.content !== expected || state.agentWritingPaths.has(uri)) {
        api.respondSaveDocument(id, false);
        return;
      }
      void state.saveFile(tab.id, false, expected).then(
        saved => api.respondSaveDocument(id, saved),
        () => api.respondSaveDocument(id, false),
      );
    });
    return () => subscription.dispose();
  }, []);

  // `window.showTextDocument`: main relays the request and waits for the
  // answer, so the extension's promise resolves when the tab really exists.
  useEffect(() => {
    const api = window.electronAPI?.ext;
    if (!api?.onShowDocument) return;
    const subscription = api.onShowDocument((request) => {
      void (async () => {
        let shown = false;
        try {
          const current = useStore.getState();
          const locked = !!(current.groupLock && current.activeTabId &&
            !current.openTabs.some(tab => tab.path === request.uri));
          const preserve = request.preserveFocus || locked;
          // A locked area keeps what it shows, so a new document stays behind.
          const target = locked ? undefined : columnTarget(request.viewColumn);
          let success: boolean;
          if (request.virtual) {
            const state = useStore.getState();
            const next = virtualTabs(state.openTabs, state.activeTabId, request.uri, request.virtual, preserve);
            if (next) {
              const tab = next.openTabs.find(item => item.path === request.uri);
              if (target !== undefined && tab && request.virtual.action === 'open') {
                // Only the target group changes what it shows.
                const move = !state.openTabs.some(item => item.path === request.uri);
                useStore.setState({ openTabs: next.openTabs });
                state.showInGroup(tab.id, target, { move, focus: !preserve });
              } else useStore.setState(next);
              if (request.virtual.action === 'change') {
                documentSyncService.change(request.uri, request.virtual.content, false);
                documentSyncService.flush(request.uri);
              }
              if (request.virtual.action === 'close') documentSyncService.close(request.uri);
            }
            success = !!next;
          } else {
            success = (await (target === undefined
              ? openFilePath(request.uri, { makeFrontmost: !preserve, asText: request.asText })
              : current.openInGroup(request.uri, target, { preserveFocus: preserve, asText: request.asText }))).success;
          }
          if (request.virtual?.action === 'close') shown = success;
          else if (success) {
            // React publishes the new document and layout after rendering
            // the tab. The host must receive both before the response.
            for (let frame = 0; frame < 30 && !documentSyncService.tracked.includes(request.uri); frame++) {
              await new Promise(resolve => setTimeout(resolve, 16));
            }
            shown = documentSyncService.tracked.includes(request.uri);
            if (shown) {
              documentSyncService.flush(request.uri);
              publishEditorLayout();
            }
          }
        } catch {
          shown = false;
        }
        api.respondShowDocument?.(request.id, shown);
      })();
    });
    return () => subscription.dispose();
  }, [openFilePath, publishEditorLayout]);

  return { selectionsRef, publishEditorLayout };
}
