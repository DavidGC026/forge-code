import type { Slice, SaveSlice } from '../contract';
import { documentSyncService } from '../../extensions/registry';

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
let autoSaveTabId: string | null = null;

export const createSaveSlice: Slice<SaveSlice> = (set, get) => ({
  scheduleAutoSave: (tabId: string) => {
    if (!get().autoSave) return;
    autoSaveTabId = tabId;
    if (autoSaveTimer) window.clearTimeout(autoSaveTimer);
    autoSaveTimer = window.setTimeout(() => {
      autoSaveTimer = null;
      const id = autoSaveTabId;
      autoSaveTabId = null;
      if (!id) return;
      const tab = get().openTabs.find((t) => t.id === id);
      if (tab?.isUnsaved && !tab.gitDiff && !tab.imageDataUrl) {
        void get().saveFile(id);
      }
    }, 1000);
  },

  saveFile: async (tabId?: string) => {
    const state = get();
    const id = tabId || state.activeTabId;
    if (!id) return;

    const tab = state.openTabs.find((t) => t.id === id);
    if (!tab || tab.gitDiff || tab.imageDataUrl) return;

    if (state.formatOnSave && state.formatActiveDocument && id === state.activeTabId) {
      try {
        await state.formatActiveDocument();
      } catch {
        /* best-effort */
      }
    }

    const latest = get().openTabs.find((t) => t.id === id);
    if (!latest) return;

    try {
      await window.electronAPI.writeFile(latest.path, latest.content);
      set((state) => ({
        openTabs: state.openTabs.map((t) =>
          t.id === id
            ? { ...t, savedContent: t.content, isUnsaved: false }
            : t
        ),
      }));
      // `onDidSaveTextDocument` must see the text that was written, so the
      // save carries it instead of racing the pending change event.
      documentSyncService.save(latest.path, latest.content);
    } catch (err) {
      console.error('Failed to save file:', err);
    }
  },
});
