import { customResource } from '../../../electron/extensions/domain/virtual-documents';
import type { Slice, LiveServerSlice } from '../contract';

export const createLiveServerSlice: Slice<LiveServerSlice> = (set, get) => ({
  // Live server initial state
  liveServerActive: false,
  liveServerPort: null,
  liveServerRoot: null,
  liveServerHtmlFile: null,
  liveServerUrl: null,

  // ── Live Server actions ─────────────────────────────────────────────
  startLiveServer: async (htmlPath: string) => {
    if (customResource(htmlPath)) return;
    try {
      const status = await window.electronAPI.liveServer.start(htmlPath);
      set({
        liveServerActive: status.active,
        liveServerPort: status.port,
        liveServerRoot: status.root,
        liveServerHtmlFile: status.htmlFile,
        liveServerUrl: status.url,
      });
    } catch (err) {
      console.error('Failed to start live server:', err);
      // Surface to the user — the underlying port may be busy, etc.
      try {
        alert(`Live Server: ${(err as Error)?.message ?? 'error desconocido'}`);
      } catch {
        /* noop in non-DOM environments */
      }
    }
  },

  stopLiveServer: async () => {
    try {
      await window.electronAPI.liveServer.stop();
    } catch (err) {
      console.error('Failed to stop live server:', err);
    }
    set({
      liveServerActive: false,
      liveServerPort: null,
      liveServerRoot: null,
      liveServerHtmlFile: null,
      liveServerUrl: null,
    });
  },

  toggleLiveServer: async (htmlPath?: string) => {
    const { liveServerActive } = get();
    if (liveServerActive) {
      await get().stopLiveServer();
      return;
    }
    // Need a path to start. Fall back to the active tab if it's an HTML file.
    let target = htmlPath;
    if (!target) {
      const state = get();
      const activeTab = state.openTabs.find((t) => t.id === state.activeTabId);
      if (
        activeTab &&
        /\.html?$/i.test(activeTab.path)
      ) {
        target = activeTab.path;
      }
    }
    if (!target) {
      console.warn('[forge] toggleLiveServer called without an HTML file.');
      return;
    }
    await get().startLiveServer(target);
  },

  refreshLiveServerStatus: async () => {
    try {
      const status = await window.electronAPI.liveServer.status();
      set({
        liveServerActive: status.active,
        liveServerPort: status.port,
        liveServerRoot: status.root,
        liveServerHtmlFile: status.htmlFile,
        liveServerUrl: status.url,
      });
    } catch (err) {
      console.debug(
        '[forge] refreshLiveServerStatus failed:',
        (err as Error)?.message,
      );
    }
  },

  _setLiveServerStatus: (payload) => {
    set({
      liveServerActive: payload.active,
      liveServerPort: payload.port,
      liveServerRoot: payload.root,
      liveServerHtmlFile: payload.htmlFile,
      liveServerUrl: payload.url,
    });
  },
});
