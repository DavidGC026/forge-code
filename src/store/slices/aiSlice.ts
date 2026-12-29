import type { Slice, AiSlice } from '../contract';
import type { ProviderId, AIMessage } from '../../types';

export const createAiSlice: Slice<AiSlice> = (set, get) => ({
  // AI panel initial state
  aiPanelVisible: false,
  aiApiKeyModalOpen: false,
  aiConfiguredProviders: [],
  aiActiveProvider: null,
  aiActiveModel: null,
  aiAvailableModels: {},
  aiModelMenuOpen: false,
  aiInitDone: false,
  aiMessages: [],
  aiStatus: 'idle',
  aiStatusText: '',
  aiPendingDiff: null,
  aiPendingDiffResolver: null,

  // Approved writes currently being committed
  agentWritingPaths: new Set<string>(),

  // ── AI Panel actions ────────────────────────────────────────────────
  toggleAIPanel: () => {
    set((state) => ({ aiPanelVisible: !state.aiPanelVisible }));
  },

  setAIApiKeyModalOpen: (open: boolean) => set({ aiApiKeyModalOpen: open }),
  refreshAIConfig: async () => {
    try {
      const cfg = await window.electronAPI.ai.getConfig();
      set({
        aiConfiguredProviders: cfg.configuredProviders,
        aiActiveProvider: cfg.activeProvider,
        aiActiveModel: cfg.activeModel,
      });
    } catch (err) {
      console.warn('[forge] refreshAIConfig failed:', (err as Error)?.message);
    }
  },
  setAIAvailableModels: (provider, models) => {
    set((state) => ({
      aiAvailableModels: { ...state.aiAvailableModels, [provider]: models },
    }));
  },
  setAIActive: async (provider, model) => {
    // Optimistic update: write to the in-memory store IMMEDIATELY so the rest
    // of the renderer (TopBar label, runUserPrompt readers, etc.) reflects
    // the new selection on the very next tick. Persistence to disk is
    // best-effort and happens afterwards — even if it fails the current
    // session uses the new model.
    set({ aiActiveProvider: provider, aiActiveModel: model });
    try {
      await window.electronAPI.ai.setActive(provider, model);
      console.debug('[forge] setAIActive persisted:', provider, model);
    } catch (err) {
      console.warn('[forge] setAIActive persist failed:', (err as Error)?.message);
    }
  },
  /** Removes a provider's API key. If that provider was active, clears the
   *  active provider/model selection. Refreshes the configured-providers list. */
  removeAIProvider: async (provider) => {
    try {
      await window.electronAPI.ai.removeApiKey(provider);
    } catch (err) {
      console.warn('[forge] removeAIProvider failed:', (err as Error)?.message);
    }
    set((state) => {
      const wasActive = state.aiActiveProvider === provider;
      const nextAvailable = { ...state.aiAvailableModels };
      delete nextAvailable[provider];
      return {
        aiConfiguredProviders: state.aiConfiguredProviders.filter((p) => p !== provider),
        aiActiveProvider: wasActive ? null : state.aiActiveProvider,
        aiActiveModel: wasActive ? null : state.aiActiveModel,
        aiAvailableModels: nextAvailable,
      };
    });
    // Persist the cleared active selection if needed.
    const s = get();
    if (s.aiActiveProvider === null) {
      try {
        await window.electronAPI.ai.setActive('' as ProviderId, '');
      } catch {
        /* best-effort */
      }
    }
  },
  setAIModelMenuOpen: (open: boolean) => set({ aiModelMenuOpen: open }),
  addAIMessage: (msg) => {
    set((state) => ({ aiMessages: [...state.aiMessages, msg] }));
  },
  updateAIMessage: (id, patch) => {
    set((state) => ({
      aiMessages: state.aiMessages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    }));
  },
  appendToAIMessage: (id, text) => {
    set((state) => ({
      aiMessages: state.aiMessages.map((m) =>
        m.id === id ? { ...m, content: m.content + text } : m,
      ),
    }));
  },
  clearAIConversation: () => {
    set({
      aiMessages: [],
      aiStatus: 'idle',
      aiStatusText: '',
      aiPendingDiff: null,
      aiPendingDiffResolver: null,
    });
  },
  setAIStatus: (status, text) => {
    set({ aiStatus: status, aiStatusText: text ?? '' });
  },
  setAIInitDone: (done) => set({ aiInitDone: done }),
  setAIPendingDiff: (diff, resolver) => {
    set({ aiPendingDiff: diff, aiPendingDiffResolver: resolver ?? null });
  },
  setAIMessages: (messages) => set({ aiMessages: messages }),

  /** Load `.forge/history.json` from disk for the given workspace.
   *  Replaces aiMessages and toggles `aiInitDone` based on file existence. */
  loadProjectHistory: async (workspacePath) => {
    if (!workspacePath || !window.electronAPI?.forge) {
      set({ aiMessages: [], aiInitDone: false });
      return;
    }
    try {
      const history = await window.electronAPI.forge.readHistory(workspacePath);
      if (history === null) {
        // history.json does not exist → /init has not been run yet.
        set({
          aiMessages: [],
          aiInitDone: false,
          aiStatus: 'idle',
          aiStatusText: '',
          aiPendingDiff: null,
          aiPendingDiffResolver: null,
        });
        return;
      }
      // Sanitise: never restore a stale "streaming" flag on assistant
      // messages and drop any in-flight `liveWrites`. They cannot resume
      // across runs and would otherwise leak a stuck UI state.
      const safe = (Array.isArray(history) ? history : []).map((m: AIMessage) => ({
        ...m,
        streaming: false,
        liveWrites: m.liveWrites?.map((w) => ({ ...w, done: true })) ?? undefined,
      }));
      set({
        aiMessages: safe,
        aiInitDone: true,
        aiStatus: 'idle',
        aiStatusText: '',
        aiPendingDiff: null,
        aiPendingDiffResolver: null,
      });
    } catch (err) {
      console.warn('[forge] loadProjectHistory failed:', (err as Error)?.message);
      set({ aiMessages: [], aiInitDone: false });
    }
  },

  saveProjectHistory: async () => {
    const { workspacePath, aiMessages, aiInitDone } = get();
    if (!workspacePath || !window.electronAPI?.forge) return;
    // Don't write history for projects that haven't been /init-ed yet, to
    // avoid creating `.forge/` implicitly when the user is just exploring.
    if (!aiInitDone) return;
    try {
      await window.electronAPI.forge.writeHistory(workspacePath, aiMessages);
    } catch (err) {
      console.debug('[forge] saveProjectHistory failed:', (err as Error)?.message);
    }
  },

  agentLiveWriteUpdate: (messageId, ruta, patch) => {
    set((state) => ({
      aiMessages: state.aiMessages.map((m) => {
        if (m.id !== messageId) return m;
        const prev = m.liveWrites ?? [];
        const idx = prev.findIndex((w) => w.ruta === ruta);
        if (idx === -1) {
          return {
            ...m,
            liveWrites: [...prev, { ruta, done: false, ...patch }],
          };
        }
        const next = prev.slice();
        next[idx] = { ...next[idx], ...patch };
        return { ...m, liveWrites: next };
      }),
    }));
  },
});
