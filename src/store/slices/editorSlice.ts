import { extensionCard } from '../../extensions/extensionSearch';
import { readMountedTab } from '../../extensions/mounts';
import { cleanIpcError } from '../utils/ipcError';
import { customResource } from '../../../electron/extensions/domain/virtual-documents.ts';
import { openWith } from '../../extensions/openWith';
import { mergeProblems } from '../../extensions/diagnosticMarkers';
import type { Slice, EditorSlice, OpenFilePathOptions, SelectedNodeKind } from '../contract';
import { getLanguageFromPath, isImageFile, type InstalledExtension, type MarketplaceExtension, type Tab, type TreeNode, type CursorPosition, type Problem } from '../../types';
import { countLines, findTextReveal, keepsFocus, notifyActiveLanguage, resourceName, resolveWorkspacePath } from '../utils/editorPaths';

export const createEditorSlice: Slice<EditorSlice> = (set, get) => ({
  openTabs: [],
  activeTabId: null,
  pendingEditorReveal: null,

  cursorPosition: { line: 1, column: 1 },
  commandPaletteOpen: false,

  // Quick Open initial state
  groupLock: null,
  quickOpenOpen: false,
  quickOpenMode: 'files',

  problems: [],
  formatActiveDocument: null,
  runEditorAction: null,

  // ── Quick Open actions ──────────────────────────────────────────────
  setQuickOpenOpen: (open, mode = 'files') => {
    set({ quickOpenOpen: open, quickOpenMode: mode, ...(open && { commandPaletteOpen: false }) });
  },

  registerRunEditorAction: (fn) => {
    set({ runEditorAction: fn });
  },

  registerFormatActiveDocument: (fn) => {
    set({ formatActiveDocument: fn });
  },

  updateProblemsForFile: (filePath: string, problems: Problem[]) => {
    set(state => ({ problems: mergeProblems(state.problems, problems, 'lsp', filePath) }));
  },

  clearProblems: () => {
    set(state => ({ problems: mergeProblems(state.problems, [], 'lsp') }));
  },

  replaceExtensionProblems: (problems: Problem[]) => {
    set(state => ({ problems: mergeProblems(state.problems, problems, 'extensions') }));
  },

  // ── Extension actions (rest live in extensionSlice) ─────────────────
  openExtensionDetail: (ext: InstalledExtension | MarketplaceExtension) => {
    const tabId = `extension:${ext.id}`;
    const { openTabs } = get();
    const existing = openTabs.find((t) => t.id === tabId);
    if (existing) {
      set({ activeTabId: tabId });
      return;
    }
    const newTab: Tab = {
      id: tabId,
      name: ext.displayName || ('name' in ext ? ext.name : ext.id),
      path: `openvsx:${ext.id}`,
      content: '',
      savedContent: '',
      language: 'plaintext',
      isUnsaved: false,
      extension: extensionCard(ext),
    };
    set((state) => ({
      openTabs: [...state.openTabs, newTab],
      activeTabId: tabId,
    }));
  },

  openFile: async (node: TreeNode) => {
    if (node.type !== 'file') return;
    await get().openFilePath(node.path);
  },

  openFilePath: async (filePath: string, options?: OpenFilePathOptions) => {
    const { workspacePath, openTabs } = get();
    if (!filePath) {
      return { success: false, filePath, message: 'Missing file path.' };
    }

    if (customResource(filePath)) {
      let tab = openTabs.find(item => (item.virtual || item.mounted) && item.path === filePath);
      if (!tab && workspacePath) {
        try {
          const loaded = await readMountedTab(filePath);
          if (get().workspacePath !== workspacePath) return { success: false, filePath };
          tab = get().openTabs.find(item => item.id === loaded.id);
          if (!tab) {
            tab = loaded;
            set(state => ({ openTabs: [...state.openTabs, loaded] }));
          }
        } catch (error) { return { success: false, filePath, message: cleanIpcError((error as Error).message) }; }
      }
      if (!tab || tab.mounted?.disconnected)
        return { success: false, filePath, message: 'El documento virtual ya no está disponible.' };
      const preserveFocus = keepsFocus(options);
      if (options?.makeFrontmost !== false) get().setActiveTab(tab.id);
      const reveal = findTextReveal(tab.content, options);
      if (reveal) set({ pendingEditorReveal: { id: Date.now(), filePath, selection: reveal, preserveFocus } });
      return { success: true, filePath, languageId: tab.language, lineCount: countLines(tab.content) };
    }
    const resolvedPath = workspacePath
      ? resolveWorkspacePath(workspacePath, filePath)
      : filePath;
    let existingTab = openTabs.find((t) => !t.gitDiff && !t.extension && !t.webview && t.path === resolvedPath);
    const makeFrontmost = options?.makeFrontmost !== false;

    if (options?.chooseEditor || (!options && !existingTab && workspacePath)) {
      const outcome = await openWith(resolvedPath, !!options?.chooseEditor,
        () => get().workspacePath === workspacePath, async choice => {
          const target = get().openTabs.find(t => t.path === resolvedPath && !t.gitDiff && !t.extension && !t.webview);
          if (!target) return true;
          const book = choice !== 'builtin' && choice.notebook ? choice : null;
          if (!target.notebook && !book) return true;
          if (book && target.notebook?.type === book.viewType && target.notebook.owner === book.owner) return true;
          return get().closeTab(target.id);
        });
      if (outcome === 'opened') {
        set({ selectedPath: resolvedPath, selectedKind: 'file' });
        return { success: true, filePath: resolvedPath };
      }
      if (typeof outcome === 'object') set({ saveError: outcome.error });
      if (outcome === 'failed') set({ saveError: 'No se pudo abrir la vista. Elige otro editor con «Abrir con…».' });
      if (outcome !== 'builtin') return { success: false, filePath: resolvedPath };
      existingTab = get().openTabs.find(t => !t.gitDiff && !t.extension && !t.webview && t.path === resolvedPath);
    }
    if (existingTab?.notebook) {
      if (options?.asText) return { success: false, filePath: resolvedPath };
      if (makeFrontmost) get().setActiveTab(existingTab.id);
      return { success: true, filePath: resolvedPath };
    }
    if (options?.asText && existingTab?.imageDataUrl) return { success: false, filePath: resolvedPath };

    if (existingTab) {
      const reveal = findTextReveal(existingTab.content, options);
      const tab = existingTab;
      if (tab.custom && (options?.chooseEditor || reveal)) {
        await window.electronAPI.ext.webviews.request({ action: 'close', key: tab.custom.key });
      }
      set((state) => ({
        ...(makeFrontmost ? { activeTabId: tab.id } : {}),
        selectedPath: resolvedPath,
        selectedKind: 'file',
        pendingEditorReveal: reveal
          ? {
              id: Date.now(),
              filePath: resolvedPath,
              selection: reveal,
              preserveFocus: keepsFocus(options),
            }
          : state.pendingEditorReveal,
      }));
      return {
        success: true,
        filePath: resolvedPath,
        languageId: existingTab.language,
        lineCount: countLines(existingTab.content),
      };
    }

    try {
      // Image files (png/jpg/jpeg/gif/webp/bmp/ico/svg) are opened as
      // image-preview tabs rather than text editors. Reading the bytes as a
      // utf-8 string would produce garbage for binary formats and break
      // SVGs that contain non-utf-8 binary attachments. We ship a base64
      // data URL to the renderer instead so <img> can decode it natively.
      if (!options?.asText && isImageFile(resolvedPath)) {
        const { dataUrl, size } = await window.electronAPI.readImageDataUrl(resolvedPath);
        const name = resourceName(resolvedPath);
        const newTab: Tab = {
          id: resolvedPath,
          name,
          path: resolvedPath,
          // Empty content — the image is rendered from `imageDataUrl`.
          content: '',
          savedContent: '',
          // Use 'image' as a sentinel value so the UI can opt-out of LSP /
          // Monaco wiring for these tabs.
          language: 'image',
          isUnsaved: false,
          imageDataUrl: dataUrl,
          fileSize: size,
        };

        set((state) => ({
          openTabs: [...state.openTabs, newTab],
          activeTabId: makeFrontmost ? newTab.id : state.activeTabId,
          selectedPath: resolvedPath,
          selectedKind: 'file',
        }));
        return {
          success: true,
          filePath: resolvedPath,
          languageId: 'image',
          lineCount: 1,
        };
      }

      const content = await window.electronAPI.readFile(resolvedPath);
      const language = getLanguageFromPath(resolvedPath);
      notifyActiveLanguage(language);
      const name = resourceName(resolvedPath);
      const reveal = findTextReveal(content, options);

      const newTab: Tab = {
        id: resolvedPath,
        name,
        path: resolvedPath,
        content,
        savedContent: content,
        language,
        isUnsaved: false,
      };

      set((state) => ({
        openTabs: [...state.openTabs, newTab],
        activeTabId: makeFrontmost ? newTab.id : state.activeTabId,
        selectedPath: resolvedPath,
        selectedKind: 'file',
        pendingEditorReveal: reveal
          ? {
              id: Date.now(),
              filePath: resolvedPath,
              selection: reveal,
              preserveFocus: keepsFocus(options),
            }
          : state.pendingEditorReveal,
      }));
      return {
        success: true,
        filePath: resolvedPath,
        languageId: language,
        lineCount: countLines(content),
      };
    } catch (err) {
      console.error('Failed to open file:', err);
      return {
        success: false,
        filePath: resolvedPath,
        message: (err as Error)?.message || 'Failed to open file.',
      };
    }
  },

  closeTab: async (tabId: string) => {
    if (!await get().canClose([tabId])) return false;
    set((state) => {
      const index = state.openTabs.findIndex((tab) => tab.id === tabId);
      const openTabs = state.openTabs.filter((tab) => tab.id !== tabId);
      const activeTabId = state.activeTabId !== tabId
        ? state.activeTabId
        : openTabs[Math.min(index, openTabs.length - 1)]?.id ?? null;
      return { openTabs, activeTabId };
    });
    return true;
  },

  closeOtherTabs: async (id: string) => {
    const closing = get().openTabs.filter(t => t.id !== id && !t.pinned).map(t => t.id);
    if (!await get().canClose(closing)) return false;
    set((state) => {
      const openTabs = state.openTabs.filter(t => !closing.includes(t.id));
      const activeTabId = openTabs.some(t => t.id === id) ? id : openTabs[0]?.id ?? null;
      return { openTabs, activeTabId };
    });
    return true;
  },

  closeAllTabs: async () => {
    const closing = get().openTabs.filter(t => !t.pinned).map(t => t.id);
    if (!await get().canClose(closing)) return false;
    set((state) => {
      const openTabs = state.openTabs.filter(t => !closing.includes(t.id));
      const activeTabId = openTabs.some(t => t.id === state.activeTabId)
        ? state.activeTabId : openTabs[0]?.id ?? null;
      return { openTabs, activeTabId };
    });
    return true;
  },

  closeSavedTabs: () => {
    set((state) => {
      const keep = state.openTabs.filter((t) => t.isUnsaved || t.pinned);
      const stillActive = keep.some((t) => t.id === state.activeTabId);
      return {
        openTabs: keep,
        activeTabId: stillActive
          ? state.activeTabId
          : keep.length > 0
            ? keep[keep.length - 1].id
            : null,
      };
    });
  },

  togglePinTab: (tabId: string) => {
    set((state) => {
      const tabs = [...state.openTabs];
      const idx = tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return {};
      const tab = { ...tabs[idx], pinned: !tabs[idx].pinned };
      tabs.splice(idx, 1);
      const pinnedCount = tabs.filter((t) => t.pinned).length;
      // Pinning appends at the end of the pinned region; unpinning drops the
      // tab right after it (start of the unpinned region).
      tabs.splice(pinnedCount, 0, tab);
      return { openTabs: tabs };
    });
  },

  moveTab: (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    set((state) => {
      const tabs = [...state.openTabs];
      const from = tabs.findIndex((t) => t.id === sourceId);
      if (from === -1) return {};
      const [tab] = tabs.splice(from, 1);
      let to = tabs.findIndex((t) => t.id === targetId);
      if (to === -1) return {};
      // Dragging rightwards drops after the target; leftwards, before it.
      if (from <= to) to += 1;
      // Keep each tab inside its own region (pinned first, then unpinned).
      const pinnedCount = tabs.filter((t) => t.pinned).length;
      to = tab.pinned ? Math.min(to, pinnedCount) : Math.max(to, pinnedCount);
      tabs.splice(to, 0, tab);
      return { openTabs: tabs };
    });
  },

  cycleTab: (direction: 1 | -1) => {
    const { openTabs, activeTabId } = get();
    if (openTabs.length < 2) return;
    const idx = openTabs.findIndex((t) => t.id === activeTabId);
    const next = openTabs[(idx + direction + openTabs.length) % openTabs.length];
    get().setActiveTab(next.id);
  },

  setActiveTab: (tabId: string) => {
    // Switching tabs also moves the sidebar selection to the active file so
    // the folder-highlight chain follows the active editor.
    const tab = get().openTabs.find((t) => t.id === tabId);
    set({
      activeTabId: tabId,
      ...(tab && !tab.virtual && !tab.mounted && !tab.extension && !tab.webview ? { selectedPath: tab.path, selectedKind: 'file' as SelectedNodeKind } : {}),
    });
    notifyActiveLanguage(tab?.language);
  },

  updateTabContent: (tabId: string, content: string) => {
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.id === tabId && !t.virtual && (!t.mounted || t.mounted.writable)
          ? { ...t, content, isUnsaved: content !== t.savedContent }
          : t
      ),
    }));
    get().scheduleAutoSave(tabId);
  },

  clearPendingEditorReveal: (id: number) => {
    set((state) => (
      state.pendingEditorReveal?.id === id
        ? { pendingEditorReveal: null }
        : {}
    ));
  },

  setCursorPosition: (pos: CursorPosition) => {
    set({ cursorPosition: pos });
  },

  setCommandPaletteOpen: (open: boolean) => {
    set({ commandPaletteOpen: open });
  },
});
