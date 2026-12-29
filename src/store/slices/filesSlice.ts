import type { Slice, FilesSlice } from '../contract';
import { dirname, joinPath } from '../utils/editorPaths';

export const createFilesSlice: Slice<FilesSlice> = (set, get) => ({
  /** Smart "+" target resolution.
   *
   *  - Nothing selected → workspace root.
   *  - Folder selected → that folder.
   *  - File selected → the file's parent folder.
   *
   *  Returns null when there is no workspace open. */
  resolveCreateParent: () => {
    const { workspacePath, selectedPath, selectedKind } = get();
    if (!workspacePath) return null;
    if (!selectedPath || !selectedKind) return workspacePath;
    if (selectedKind === 'directory') return selectedPath;
    // file selected → use its parent directory
    return dirname(selectedPath) || workspacePath;
  },

  createNewFile: async (parentPath: string, fileName: string) => {
    const fullPath = joinPath(parentPath, fileName);
    try {
      await window.electronAPI.createFile(fullPath);
      await get().refreshFileTree();
    } catch (err) {
      console.error('Failed to create file:', err);
    }
  },

  createNewDirectory: async (parentPath: string, dirName: string) => {
    const fullPath = joinPath(parentPath, dirName);
    try {
      await window.electronAPI.createDirectory(fullPath);
      await get().refreshFileTree();
    } catch (err) {
      console.error('Failed to create directory:', err);
    }
  },

  deleteItem: async (itemPath: string) => {
    try {
      const affected = (file: string) => file === itemPath ||
        file.startsWith(itemPath + '/') || file.startsWith(itemPath + '\\');
      const tabs = get().openTabs.filter(t => affected(t.path));
      if (tabs.some(t => t.isUnsaved)) {
        set({ saveError: 'Hay cambios sin guardar. Cierra los archivos afectados antes de eliminarlos.' });
        return;
      }
      await window.electronAPI.deleteItem(itemPath);
      set((state) => {
        const newTabs = state.openTabs.filter((t) => !affected(t.path) || t.isUnsaved);
        let newActiveId = state.activeTabId;
        if (state.activeTabId && !newTabs.find((t) => t.id === state.activeTabId)) {
          newActiveId = newTabs.length > 0 ? newTabs[newTabs.length - 1].id : null;
        }
        const clearedSelection =
          state.selectedPath &&
          (state.selectedPath === itemPath ||
            state.selectedPath.startsWith(itemPath + '/') ||
            state.selectedPath.startsWith(itemPath + '\\'));
        return {
          openTabs: newTabs,
          activeTabId: newActiveId,
          ...(clearedSelection
            ? { selectedPath: null, selectedKind: null }
            : {}),
        };
      });
      await get().refreshFileTree();
    } catch (err) {
      console.error('Failed to delete item:', err);
    }
  },

  renameItem: async (oldPath: string, newName: string) => {
    const newPath = joinPath(dirname(oldPath), newName);
    const notebooks = get().openTabs.filter(tab => tab.notebook &&
      (tab.path === oldPath || tab.path.startsWith(oldPath + '/') || tab.path.startsWith(oldPath + '\\')));
    for (const tab of notebooks) if (!await get().closeTab(tab.id)) return;
    try {
      await window.electronAPI.renameItem(oldPath, newPath);
      set((state) => {
        let newSelectedPath = state.selectedPath;
        if (state.selectedPath === oldPath) {
          newSelectedPath = newPath;
        } else if (
          state.selectedPath &&
          (state.selectedPath.startsWith(oldPath + '/') ||
            state.selectedPath.startsWith(oldPath + '\\'))
        ) {
          newSelectedPath = newPath + state.selectedPath.substring(oldPath.length);
        }
        return {
          openTabs: state.openTabs.map((t) => {
            if (t.path === oldPath) {
              return { ...t, id: newPath, path: newPath, name: newName };
            }
            if (t.path.startsWith(oldPath + '/') || t.path.startsWith(oldPath + '\\')) {
              const rest = t.path.substring(oldPath.length);
              const np = newPath + rest;
              return { ...t, id: np, path: np };
            }
            return t;
          }),
          activeTabId: state.activeTabId && (state.activeTabId === oldPath ||
            state.activeTabId.startsWith(oldPath + '/') || state.activeTabId.startsWith(oldPath + '\\'))
            ? newPath + state.activeTabId.slice(oldPath.length) : state.activeTabId,
          selectedPath: newSelectedPath,
        };
      });
      await get().refreshFileTree();
    } catch (err) {
      console.error('Failed to rename:', err);
    }
  },
});
