import type { Slice, SaveChoice, SavePrompt, SaveSlice } from '../contract';
import type { Tab } from '../../types';
import { documentSyncService } from '../../extensions/registry';
import { cleanIpcError } from '../utils/ipcError';

const editable = (tab: Tab) => !tab.virtual && !tab.extension && !tab.webview && !tab.imageDataUrl && !tab.gitDiff;

export const createSaveSlice: Slice<SaveSlice> = (set, get) => {
  const timers = new Map<string, number>();
  const writes = new Map<string, Promise<boolean>>();
  let closing = false;
  const find = (id: string) => get().openTabs.find((t) => t.id === id);
  const dirty = (ids?: readonly string[]) =>
    get().openTabs.filter((t) => editable(t) && t.isUnsaved && (!ids || ids.includes(t.id)));

  function ask(prompt: Omit<SavePrompt, 'respond'>): Promise<SaveChoice> {
    if (get().savePrompt) return Promise.resolve('cancel');
    return new Promise((resolve) => {
      const respond = (choice: SaveChoice) => {
        if (get().savePrompt?.respond !== respond) return;
        set({ savePrompt: null });
        resolve(choice);
      };
      set({ savePrompt: { ...prompt, respond } });
    });
  }

  function cancelAutoSave(id?: string) {
    for (const [key, timer] of timers) {
      if (id && key !== id) continue;
      window.clearTimeout(timer);
      timers.delete(key);
    }
  }

  function scheduleAutoSave(id: string) {
    cancelAutoSave(id);
    if (!get().autoSave || !find(id)?.isUnsaved || find(id)?.mounted?.disconnected) return;
    timers.set(id, window.setTimeout(() => {
      timers.delete(id);
      if (!get().autoSave || !find(id)?.isUnsaved) return;
      if (closing || get().savePrompt) return scheduleAutoSave(id);
      void saveFile(id, true);
    }, 1000));
  }

  function complete(tab: Tab, disk: string, reload = false) {
    if (find(tab.id)?.path !== tab.path) return false;
    set((state) => ({
      saveError: null,
      openTabs: state.openTabs.map((entry) => {
        if (entry.id !== tab.id) return entry;
        const content = reload ? disk : entry.content;
        return { ...entry, content, savedContent: disk, isUnsaved: content !== disk };
      }),
    }));
    if (tab.notebook || tab.mounted?.disconnected) return find(tab.id)?.isUnsaved === false;
    // An SSH round trip can outlive a keystroke. Tell the host what reached
    // disk, then restore the newer dirty snapshot in the correct order.
    if (!reload) documentSyncService.save(tab.path, disk);
    const current = find(tab.id);
    if (current?.isUnsaved || reload) {
      documentSyncService.change(tab.path, current?.content ?? disk, !reload);
    }
    return !!current && !current.isUnsaved;
  }

  async function saveNotebook(tab: Tab, prompt: boolean) {
    const key = tab.notebook!.key;
    const api = window.electronAPI.ext.notebooks;
    const save = (overwrite?: number) => api.request({ action: 'save', key, content: tab.content, overwrite });
    const result = await save();
    if (result.ok) return complete(tab, result.content ?? tab.content);
    if (!result.conflict || !prompt || get().savePrompt) throw new Error(result.error);
    const choice = await ask({ kind: 'conflict', files: [tab.path], missing: result.missing });
    if (find(tab.id)?.content !== tab.content) return false;
    if (choice === 'reload' && !result.missing) {
      const loaded = await api.request({ key, action: 'reload', conflict: result.conflict });
      if (!loaded.ok) throw new Error(loaded.error);
      if (loaded.content && find(tab.id)?.content === tab.content) complete(tab, loaded.content, true);
      return false;
    }
    if (choice !== 'overwrite') return false;
    const retry = await save(result.conflict);
    if (!retry.ok) throw new Error(retry.error);
    return complete(tab, retry.content ?? tab.content);
  }

  async function write(id: string, automatic: boolean, expected?: string) {
    const state = get();
    const before = find(id);
    if (!before || !editable(before) || state.agentWritingPaths.has(before.path)) return false;
    if (expected !== undefined && before.content !== expected) return false;
    if (before.notebook?.run) {
      if (!automatic) set({ saveError: 'Detén la ejecución del cuaderno para guardar.' });
      return false;
    }
    if (automatic && (!state.autoSave || !before.isUnsaved)) return !before.isUnsaved;
    if (!before.mounted && !before.notebook && !before.custom && state.formatOnSave && id === state.activeTabId) {
      try { await state.formatActiveDocument?.(); } catch { /* best-effort formatting */ }
    }
    const initial = find(id);
    if (!initial || initial.path !== before.path || get().agentWritingPaths.has(initial.path)) return false;
    let tab = initial;
    try {
      if (tab.notebook) return await saveNotebook(tab, !automatic && expected === undefined);
      if (tab.mounted?.disconnected) {
        if (automatic || expected !== undefined) return false;
        return await window.electronAPI.ext.mounts.saveCopy(tab.content) && complete(tab, tab.content);
      }
      if (tab.mounted && !tab.mounted.writable) return false;
      if (!tab.mounted && /^[a-z][a-z0-9+.-]+:/i.test(tab.path) && !tab.path.startsWith('ssh://')) return false;
      const prepare = window.electronAPI.ext?.prepareSave;
      if (prepare && !tab.custom) {
        documentSyncService.change(tab.path, tab.content, tab.isUnsaved);
        const version = documentSyncService.revisionFor(tab.path, tab.content);
        if (version !== undefined) {
          const result = await prepare(tab.path, version, automatic ? 2 : 1);
          const current = find(id);
          if (result === false || !current || current.path !== tab.path || current.content !== (result ?? tab.content) ||
              current.savedContent !== tab.savedContent || get().agentWritingPaths.has(tab.path) || current.mounted?.disconnected)
            return false;
          tab = current;
          cancelAutoSave(id);
        }
      }
      const save = (base: string | null) => tab.mounted
        ? window.electronAPI.ext.mounts.request({ action: 'save', key: tab.mounted.key,
          uri: tab.path, content: tab.content, expected: base })
        : window.electronAPI.saveDocument(tab.path, tab.content, base);
      const result = await save(tab.savedContent);
      if (result.saved) return complete(tab, tab.content);
      if (automatic || expected !== undefined || get().savePrompt) {
        set({ saveError: 'Cambió fuera de Forge Code. Revisa ' + tab.name + ' con Guardar.' });
        return false;
      }
      const choice = await ask({ kind: 'conflict', files: [tab.path], missing: result.disk === null });
      if (find(id)?.content !== tab.content || find(id)?.path !== tab.path) return false;
      if (choice === 'reload' && result.disk !== null) {
        complete(tab, result.disk, true);
        return false;
      }
      if (choice !== 'overwrite') return false;
      // Approval covers only the conflicting version we just showed.
      const retry = await save(result.disk);
      if (!retry.saved) throw new Error('El archivo volvió a cambiar. Revisa la nueva versión.');
      return complete(tab, tab.content);
    } catch (err) {
      set({ saveError: 'No se pudo guardar ' + tab.name + '. ' + cleanIpcError(String((err as Error).message ?? err)) });
      return false;
    }
  }

  function saveFile(id = get().activeTabId ?? '', automatic = false, expected?: string): Promise<boolean> {
    if (!id || get().savePrompt) return Promise.resolve(false);
    cancelAutoSave(id);
    const previous = writes.get(id);
    const operation = (previous ?? Promise.resolve()).then(() => write(id, automatic, expected));
    writes.set(id, operation);
    return operation.finally(() => {
      if (writes.get(id) === operation) writes.delete(id);
    });
  }

  async function saveAll(ids?: readonly string[]) {
    for (const tab of dirty(ids)) {
      if (!(await saveFile(tab.id))) {
        if (find(tab.id)) get().setActiveTab(tab.id);
        return false;
      }
    }
    return !dirty(ids).length;
  }

  async function canClose(ids?: readonly string[]): Promise<boolean> {
    if (closing || get().savePrompt) return false;
    closing = true;
    try {
      const selected = (id: string) => !ids || ids.includes(id);
      if (get().openTabs.some(t => selected(t.id) && get().agentWritingPaths.has(t.path))) {
        set({ saveError: 'Espera a que el asistente termine de escribir antes de cerrar.' });
        return false;
      }
      const pending = [...writes].filter(([id]) => selected(id)).map(([, task]) => task);
      if (pending.length) await Promise.all(pending);
      const tabs = dirty(ids);
      if (tabs.length) {
        const choice = await ask({ kind: 'close', files: tabs.map(t => t.path) });
        if (choice === 'save') {
          if (!await saveAll(ids)) return false;
        } else if (choice === 'discard') {
          // Never discard changes that arrived while the user was deciding.
          if (dirty(ids).some(now => !tabs.some(t => t.id === now.id && t.content === now.content))) return false;
        } else return false;
      }
      if (ids) ids.forEach(cancelAutoSave);
      else cancelAutoSave();
      return true;
    } finally {
      closing = false;
    }
  }

  return {
    saveFile, saveAll, canClose, cancelAutoSave, scheduleAutoSave,
    savePrompt: null, saveError: null, dismissSaveError: () => set({ saveError: null }),
  };
};
