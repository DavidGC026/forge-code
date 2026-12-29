import { defaultUpdates, type UpdateRequest, type UpdateSnapshot } from '../../../electron/extensions/domain/extension-updates';
import type { Slice } from '../contract';
import { cleanIpcError } from '../utils/ipcError';

export interface UpdateSlice {
  extensionUpdates: Record<string, string>;
  updateStatus: UpdateSnapshot;
  watchUpdates(): () => void;
  changeUpdates(input: UpdateRequest): Promise<void>;
  checkExtensionUpdates(): Promise<void>;
  updateExtension(id: string): Promise<string | null>;
}

export const createUpdateSlice: Slice<UpdateSlice> = (set, get) => {
  function accept(snapshot: UpdateSnapshot) {
    if (snapshot.revision < get().updateStatus.revision) return;
    set({ updateStatus: snapshot, extensionUpdates: Object.fromEntries(
      snapshot.available.map(item => [item.id, item.latestVersion]),
    ) });
  }
  return {
    extensionUpdates: {},
    updateStatus: defaultUpdates(),
    watchUpdates() {
      const api = window.electronAPI?.ext?.updates;
      if (!api) return () => {};
      const subscription = api.onChange(accept);
      void api.snapshot().then(accept).catch(() => {});
      return () => subscription.dispose();
    },
    async changeUpdates(input) {
      set({ extError: null });
      try {
        const api = window.electronAPI?.ext?.updates;
        if (!api) throw new Error('La gestión de actualizaciones requiere la aplicación de escritorio.');
        accept(await api.request(input));
      } catch (err) {
        set({ extError: cleanIpcError((err as Error).message || 'No se pudo cambiar la actualización.') });
      }
    },
    checkExtensionUpdates() { return get().changeUpdates({ action: 'check' }); },
    async updateExtension(id) {
      const version = get().extensionUpdates[id];
      if (!version) return 'Vuelve a buscar actualizaciones.';
      const channel = get().updateStatus.policies[id]?.channel;
      return get().installExtensionById(id, { version, channel });
    },
  };
};
