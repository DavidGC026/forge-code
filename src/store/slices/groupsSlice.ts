import type { Slice, OpenFilePathOptions, OpenFileResult } from '../contract';
import {
  firstGroup, joinGroups, placeTab, removeViews, type EditorGroup, type GroupTarget,
} from '../utils/editorGroups';

export type SplitDirection = 'row' | 'column';
type CloseFilter = { except?: string; savedOnly?: boolean };
export interface GroupsSlice {
  /** One or two, in the order they are drawn. */
  editorGroups: EditorGroup[];
  /** Index of the group which `activeTabId` belongs to. */
  focusedGroup: number;
  splitDirection: SplitDirection;
  splitRatio: number;
  /** Shows a document in the other group, which is created if needed. */
  splitEditor: (direction?: SplitDirection, tabId?: string) => boolean;
  showInGroup: (tabId: string, target: GroupTarget, options?: { move?: boolean; focus?: boolean }) => boolean;
  /** Opens a file straight into a group, leaving the other as it was. */
  openInGroup: (file: string, target: GroupTarget, options?: OpenFilePathOptions) => Promise<OpenFileResult>;
  focusGroup: (index: number) => void;
  joinEditorGroups: () => void;
  setSplitDirection: (direction: SplitDirection) => void;
  setSplitRatio: (ratio: number) => void;
  /** Closes the document, unless the other group is still showing it. */
  closeView: (tabId: string, group?: number) => Promise<boolean>;
  closeGroupTabs: (group: number, filter?: CloseFilter) => Promise<boolean>;
}

export const createGroupsSlice: Slice<GroupsSlice> = (set, get) => ({
  editorGroups: firstGroup(),
  focusedGroup: 0,
  splitDirection: 'row',
  splitRatio: 0.5,

  splitEditor: (direction, tabId = get().activeTabId ?? '') => {
    const next = placeTab(get(), tabId, 'other');
    if (!next) return false;
    set({ ...next, ...(direction && { splitDirection: direction }), ...(get().editorGroups.length < 2 && { splitRatio: 0.5 }) });
    return true;
  },

  showInGroup: (tabId, target, options) => {
    if (!get().openTabs.some(tab => tab.id === tabId)) return false;
    // A lone tab which cannot be duplicated stays where it is.
    set(state => placeTab(state, tabId, target, options) ?? { activeTabId: tabId });
    return true;
  },

  openInGroup: async (file, target, options) => {
    const before = get();
    const origin = before.editorGroups[before.focusedGroup];
    // Without options the preferred editor is used, and that one decides
    // by itself which tab to activate.
    const result = await before.openFilePath(file, options && { ...options, makeFrontmost: false });
    const tab = get().openTabs.find(item => !item.gitDiff && !item.extension &&
      (item.path === result.filePath || item.webview?.editor?.file === result.filePath));
    if (!result.success || !tab) return result;
    set(state => {
      const existed = before.openTabs.some(item => item.id === tab.id);
      const next = placeTab(state, tab.id, target, { move: !existed, focus: !options?.preserveFocus });
      if (!next) return { activeTabId: tab.id };
      const editorGroups = next.editorGroups.map((group, index) =>
        group.id === origin.id && index !== next.focusedGroup && origin.active && group.tabs.includes(origin.active)
          ? { ...group, active: origin.active } : group);
      return { ...next, editorGroups };
    });
    return result;
  },

  focusGroup: (index) => {
    const { editorGroups, focusedGroup } = get();
    if (index === focusedGroup || !editorGroups[index]) return;
    const { active } = editorGroups[index];
    set({ focusedGroup: index, activeTabId: active });
    // The explorer and the language services follow, as with any other tab.
    if (active) get().setActiveTab(active);
  },

  joinEditorGroups: () => { if (get().editorGroups.length > 1) set(joinGroups(get())); },
  setSplitDirection: (splitDirection) => set({ splitDirection }),
  setSplitRatio: (ratio) => set({ splitRatio: Math.max(0.15, Math.min(0.85, ratio)) }),

  closeView: async (tabId, group = get().focusedGroup) => {
    const { editorGroups } = get();
    if (!editorGroups.some((item, index) => index !== group && item.tabs.includes(tabId)) ||
        !editorGroups[group]?.tabs.includes(tabId)) return get().closeTab(tabId);
    set(removeViews(get(), group, [tabId]));
    return true;
  },

  closeGroupTabs: async (group, { except, savedOnly } = {}) => {
    const { editorGroups, openTabs, canClose } = get();
    const target = editorGroups[group];
    if (!target) return false;
    const ids = openTabs.filter(tab => target.tabs.includes(tab.id) && !tab.pinned && tab.id !== except &&
      !(savedOnly && tab.isUnsaved)).map(tab => tab.id);
    const shared = (id: string) => get().editorGroups.some(item => item.id !== target.id && item.tabs.includes(id));
    if (!savedOnly && !await canClose(ids.filter(id => !shared(id)))) return false;
    set(state => {
      const index = state.editorGroups.findIndex(item => item.id === target.id);
      if (index < 0) return {};
      const closing = new Set(ids.filter(id => !shared(id)));
      const next = removeViews(state, index, ids);
      if (except) next.editorGroups[index] = { ...next.editorGroups[index], active: except };
      return {
        ...next, activeTabId: next.editorGroups[state.focusedGroup].active,
        openTabs: state.openTabs.filter(tab => !closing.has(tab.id)),
      };
    });
    return true;
  },
});
