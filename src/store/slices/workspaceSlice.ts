import type { Slice, WorkspaceSlice, SelectedNode } from '../contract';
import { lspClient } from '../../lsp/client';
import type { FsChangeEvent } from '../../types';

export const createWorkspaceSlice: Slice<WorkspaceSlice> = (set, get) => ({
  // Initial state
  workspacePath: null,
  workspaceName: null,
  fileTree: [],
  expandedFolders: new Set<string>(),
  selectedPath: null,
  selectedKind: null,

  openFolder: async (folderPath?: string) => {
    try {
      // Defensive: this action is sometimes wired directly into onClick
      // handlers (e.g. <button onClick={openFolder} />), which would pass a
      // React SyntheticEvent as `folderPath`. That non-serializable object
      // cannot be cloned through Electron IPC and triggers the
      // "An object could not be cloned" error in the renderer. Coerce
      // non-string values to undefined so we fall back to the file dialog.
      const safeFolderPath = typeof folderPath === 'string' ? folderPath : undefined;

      const resolvedFolderPath =
        safeFolderPath ?? (await window.electronAPI.openFolder());
      if (!resolvedFolderPath || typeof resolvedFolderPath !== 'string') return;

      // Before switching, persist the outgoing project's conversation so
      // we don't lose any unsaved AI messages.
      try {
        await get().saveProjectHistory();
      } catch (err) {
        console.debug(
          '[forge] saveProjectHistory before switch failed:',
          (err as Error)?.message,
        );
      }

      const tree = await window.electronAPI.readDirectory(resolvedFolderPath);
      // Use a regex that handles both forward and back slashes (Windows paths
      // with only backslashes were previously returning the whole path here).
      const segments = resolvedFolderPath.split(/[\\/]/).filter(Boolean);
      const name = segments.length > 0 ? segments[segments.length - 1] : resolvedFolderPath;

      set({
        workspacePath: resolvedFolderPath,
        workspaceName: name,
        fileTree: Array.isArray(tree) ? tree : [],
        expandedFolders: new Set<string>(),
        selectedPath: null,
        selectedKind: null,
        openTabs: [],
        activeTabId: null,
        pendingEditorReveal: null,
        // Reset AI panel state — the loader below will rehydrate it.
        aiMessages: [],
        aiInitDone: false,
        aiStatus: 'idle',
        aiStatusText: '',
        aiPendingDiff: null,
        aiPendingDiffResolver: null,
      });

      // Start (or restart) the workspace file system watcher so external
      // changes (made from the OS file explorer, terminal, etc.) refresh
      // the sidebar tree automatically. The main process tears down any
      // previous watcher when a new path is supplied.
      try {
        await window.electronAPI.watchWorkspace(resolvedFolderPath);
      } catch (err) {
        console.error('Failed to start workspace watcher:', err);
      }

      // Populate the Source Control panel / status-bar branch label.
      void get().refreshGitStatus();

      // Spawn typescript-language-server for the new workspace. The LSP
      // client handles restarts (stops the previous server first) and
      // gracefully degrades if the binary isn't installed.
      try {
        await lspClient.startWorkspace(resolvedFolderPath);
      } catch (err) {
        console.debug(
          '[forge] LSP start skipped:',
          (err as Error)?.message
        );
      }

      // Load per-project conversation history from `.forge/history.json`.
      // If the file is missing, `aiInitDone` stays false (the panel will
      // prompt the user to run `/init`).
      try {
        await get().loadProjectHistory(resolvedFolderPath);
      } catch (err) {
        console.debug(
          '[forge] loadProjectHistory in openFolder failed:',
          (err as Error)?.message,
        );
      }

      // If there's already a live terminal, cd into the new workspace so
      // the user doesn't have to do it manually. We schedule it on a small
      // timeout to give any newly-attached terminal a chance to register
      // its id with the store first.
      try {
        get().sendCdToActiveTerminal(resolvedFolderPath);
      } catch (err) {
        console.debug('[forge] cd-to-workspace skipped:', (err as Error)?.message);
      }
    } catch (err) {
      console.error('Failed to open folder:', err);
    }
  },

  refreshFileTree: async () => {
    const { workspacePath } = get();
    if (!workspacePath) return;

    try {
      const tree = await window.electronAPI.readDirectory(workspacePath);
      set({ fileTree: tree });
    } catch (err) {
      console.error('Failed to refresh file tree:', err);
    }
  },

  subscribeToFsChanges: () => {
    // Coalesce many incoming events into a single re-fetch. The main process
    // already debounces, but a second guard on the renderer side is cheap and
    // protects us from rapid-fire bursts caused by editors that write files
    // in multiple steps (truncate → write → fsync).
    let pending: number | null = null;
    let stopped = false;

    const handler = (_event: FsChangeEvent) => {
      if (stopped) return;
      if (pending !== null) return;
      pending = window.setTimeout(() => {
        pending = null;
        // Use the latest workspace path at fire time.
        get().refreshFileTree();
        // Keep the Source Control panel / status bar branch in sync with
        // external edits (git status is cheap and already double-debounced).
        void get().refreshGitStatus();
      }, 60);
    };

    if (window.electronAPI?.onFsChanged) {
      window.electronAPI.onFsChanged(handler);
    }

    return () => {
      stopped = true;
      if (pending !== null) {
        window.clearTimeout(pending);
        pending = null;
      }
      if (window.electronAPI?.offFsChanged) {
        window.electronAPI.offFsChanged(handler);
      }
    };
  },

  toggleFolder: (folderId: string) => {
    set((state) => {
      const next = new Set(state.expandedFolders);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return { expandedFolders: next };
    });
  },

  expandFolder: (folderId: string) => {
    set((state) => {
      if (state.expandedFolders.has(folderId)) return {};
      const next = new Set(state.expandedFolders);
      next.add(folderId);
      return { expandedFolders: next };
    });
  },

  closeWorkspace: () => {
    // Best-effort: persist the outgoing project's history before clearing
    // it from memory. Fire-and-forget so closing remains synchronous.
    try {
      void get().saveProjectHistory();
    } catch {
      /* best-effort; ignore */
    }

    // Tear down the workspace: clear the path, file tree, expanded folders,
    // sidebar selection and all open editor tabs. Also stop any active file
    // system watcher in the main process if the API is available.
    try {
      const stopWatcher = (window as unknown as {
        electronAPI?: { stopWatcher?: () => Promise<void> | void };
      }).electronAPI?.stopWatcher;
      if (typeof stopWatcher === 'function') {
        Promise.resolve(stopWatcher()).catch(() => {
          /* best-effort; ignore */
        });
      }
    } catch {
      /* best-effort; ignore */
    }

    // Stop the language server tied to this workspace. Fire-and-forget;
    // the LSP client clears markers and document tracking eagerly.
    try {
      void lspClient.stopWorkspace().catch(() => undefined);
    } catch {
      /* best-effort; ignore */
    }

    set({
      workspacePath: null,
      workspaceName: null,
      fileTree: [],
      expandedFolders: new Set<string>(),
      selectedPath: null,
      selectedKind: null,
      openTabs: [],
      activeTabId: null,
      pendingEditorReveal: null,
      // Reset Source Control state.
      gitIsRepo: false,
      gitBranch: null,
      gitBranches: [],
      gitChanges: [],
      gitError: null,
      problems: [],
      // Reset AI conversation when a workspace closes.
      aiInitDone: false,
      aiMessages: [],
      aiStatus: 'idle',
      aiStatusText: '',
      aiPendingDiff: null,
      aiPendingDiffResolver: null,
    });
  },

  setSelectedPath: (selection: SelectedNode | null) => {
    if (selection === null) {
      set({ selectedPath: null, selectedKind: null });
    } else {
      set({ selectedPath: selection.path, selectedKind: selection.kind });
    }
  },
});
