import type { Slice, EditorSettingsSlice, EditorState } from '../contract';

const DEFAULT_EDITOR_FONT_SIZE = 14;
const MIN_EDITOR_FONT_SIZE = 8;
const MAX_EDITOR_FONT_SIZE = 32;
const EDITOR_FONT_SIZE_STEP = 1;
const SETTINGS_STORAGE_KEY = 'forge.editorSettings.v1';
interface PersistedEditorSettings {
  autoSave: boolean;
  formatOnSave: boolean;
  formatOnType: boolean;
  inlayHints: boolean;
  linkedEditing: boolean;
  defaultFormatter: string;
  wordWrap: boolean;
  minimapEnabled: boolean;
  tabSize: number;
  gitDiffMode: 'inline' | 'side-by-side';
  editorFontSize: number;
}

const DEFAULT_EDITOR_SETTINGS: PersistedEditorSettings = {
  autoSave: false,
  formatOnSave: false,
  formatOnType: false,
  inlayHints: true,
  linkedEditing: false,
  defaultFormatter: 'auto',
  wordWrap: false,
  minimapEnabled: true,
  tabSize: 2,
  gitDiffMode: 'side-by-side',
  editorFontSize: DEFAULT_EDITOR_FONT_SIZE,
};

function clampTabSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_EDITOR_SETTINGS.tabSize;
  return Math.max(1, Math.min(8, Math.round(size)));
}

function clampEditorFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_EDITOR_FONT_SIZE;
  return Math.max(MIN_EDITOR_FONT_SIZE, Math.min(MAX_EDITOR_FONT_SIZE, Math.round(size)));
}

function snapshotEditorSettings(state: Pick<EditorState, keyof PersistedEditorSettings>): PersistedEditorSettings {
  return {
    autoSave: state.autoSave,
    formatOnSave: state.formatOnSave,
    formatOnType: state.formatOnType,
    inlayHints: state.inlayHints,
    linkedEditing: state.linkedEditing,
    defaultFormatter: state.defaultFormatter,
    wordWrap: state.wordWrap,
    minimapEnabled: state.minimapEnabled,
    tabSize: state.tabSize,
    gitDiffMode: state.gitDiffMode,
    editorFontSize: state.editorFontSize,
  };
}

function loadEditorSettings(): PersistedEditorSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_EDITOR_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      autoSave: Boolean(parsed?.autoSave),
      formatOnSave: Boolean(parsed?.formatOnSave),
      formatOnType: Boolean(parsed?.formatOnType),
      inlayHints: parsed?.inlayHints !== false,
      linkedEditing: parsed?.linkedEditing === true,
      defaultFormatter: typeof parsed?.defaultFormatter === 'string' && parsed.defaultFormatter.length <= 256
        ? parsed.defaultFormatter || 'auto' : 'auto',
      wordWrap: Boolean(parsed?.wordWrap),
      minimapEnabled:
        typeof parsed?.minimapEnabled === 'boolean'
          ? parsed.minimapEnabled
          : DEFAULT_EDITOR_SETTINGS.minimapEnabled,
      tabSize: clampTabSize(Number(parsed?.tabSize ?? DEFAULT_EDITOR_SETTINGS.tabSize)),
      gitDiffMode:
        parsed?.gitDiffMode === 'inline' || parsed?.gitDiffMode === 'side-by-side'
          ? parsed.gitDiffMode
          : DEFAULT_EDITOR_SETTINGS.gitDiffMode,
      editorFontSize: clampEditorFontSize(
        Number(parsed?.editorFontSize ?? DEFAULT_EDITOR_SETTINGS.editorFontSize),
      ),
    };
  } catch {
    return DEFAULT_EDITOR_SETTINGS;
  }
}

function persistEditorSettings(settings: PersistedEditorSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* best-effort */
  }
}

const initialEditorSettings = loadEditorSettings();

export const createEditorSettingsSlice: Slice<EditorSettingsSlice> = (set, get) => ({
  editorFontSize: initialEditorSettings.editorFontSize,
  autoSave: initialEditorSettings.autoSave,
  formatOnSave: initialEditorSettings.formatOnSave,
  formatOnType: initialEditorSettings.formatOnType,
  inlayHints: initialEditorSettings.inlayHints,
  linkedEditing: initialEditorSettings.linkedEditing,
  setLanguageOption: (option, enabled) => set(state => {
    persistEditorSettings({ ...snapshotEditorSettings(state), [option]: enabled });
    return { [option]: enabled };
  }),
  defaultFormatter: initialEditorSettings.defaultFormatter,
  wordWrap: initialEditorSettings.wordWrap,
  minimapEnabled: initialEditorSettings.minimapEnabled,
  tabSize: initialEditorSettings.tabSize,
  gitDiffMode: initialEditorSettings.gitDiffMode,

  setGitDiffMode: (mode: 'inline' | 'side-by-side') => {
    set((state) => {
      persistEditorSettings({ ...snapshotEditorSettings(state), gitDiffMode: mode });
      return {
        gitDiffMode: mode,
        openTabs: state.openTabs.map((tab) =>
          tab.gitDiff ? { ...tab, gitDiff: { ...tab.gitDiff, mode } } : tab,
        ),
      };
    });
  },

  zoomIn: () => {
    set((state) => {
      const editorFontSize = clampEditorFontSize(state.editorFontSize + EDITOR_FONT_SIZE_STEP);
      persistEditorSettings({ ...snapshotEditorSettings(state), editorFontSize });
      return { editorFontSize };
    });
  },

  zoomOut: () => {
    set((state) => {
      const editorFontSize = clampEditorFontSize(state.editorFontSize - EDITOR_FONT_SIZE_STEP);
      persistEditorSettings({ ...snapshotEditorSettings(state), editorFontSize });
      return { editorFontSize };
    });
  },

  resetZoom: () => {
    set((state) => {
      persistEditorSettings({
        ...snapshotEditorSettings(state),
        editorFontSize: DEFAULT_EDITOR_FONT_SIZE,
      });
      return { editorFontSize: DEFAULT_EDITOR_FONT_SIZE };
    });
  },

  setEditorFontSize: (size: number) => {
    set((state) => {
      const editorFontSize = clampEditorFontSize(size);
      persistEditorSettings({ ...snapshotEditorSettings(state), editorFontSize });
      return { editorFontSize };
    });
  },

  setAutoSave: (enabled: boolean) => {
    if (!enabled) get().cancelAutoSave();
    set((state) => {
      persistEditorSettings({ ...snapshotEditorSettings(state), autoSave: enabled });
      return { autoSave: enabled };
    });
    if (enabled) get().openTabs.filter(tab => tab.isUnsaved).forEach(tab => get().scheduleAutoSave(tab.id));
  },

  setFormatOnSave: (enabled: boolean) => {
    set((state) => {
      persistEditorSettings({ ...snapshotEditorSettings(state), formatOnSave: enabled });
      return { formatOnSave: enabled };
    });
  },

  setDefaultFormatter: defaultFormatter => {
    set(state => {
      persistEditorSettings({ ...snapshotEditorSettings(state), defaultFormatter });
      return { defaultFormatter };
    });
  },

  setFormatOnType: (enabled: boolean) => {
    set(state => {
      persistEditorSettings({ ...snapshotEditorSettings(state), formatOnType: enabled });
      return { formatOnType: enabled };
    });
  },

  setWordWrap: (enabled: boolean) => {
    set((state) => {
      persistEditorSettings({ ...snapshotEditorSettings(state), wordWrap: enabled });
      return { wordWrap: enabled };
    });
  },

  setMinimapEnabled: (enabled: boolean) => {
    set((state) => {
      persistEditorSettings({ ...snapshotEditorSettings(state), minimapEnabled: enabled });
      return { minimapEnabled: enabled };
    });
  },

  setTabSize: (size: number) => {
    set((state) => {
      const tabSize = clampTabSize(size);
      persistEditorSettings({ ...snapshotEditorSettings(state), tabSize });
      return { tabSize };
    });
  },
});
