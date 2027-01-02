import { create } from 'zustand';
import { useTrees } from './treeCatalog';
import type { WebPanel, WebSnapshot } from '../../electron/extensions/domain/webviews';
import type { Tab } from '../types';
import { useStore } from '../store';
import { columnTarget, groupShowing, type GroupTarget, type GroupView } from '../store/utils/editorGroups';

export const useWebSidebars = create<{ panels: WebPanel[] }>(() => ({ panels: [] }));

function updateSidebars(panels: WebPanel[]) {
  const previous = useWebSidebars.getState().panels;
  useWebSidebars.setState({ panels });
  for (const panel of panels) {
    const shown = previous.find(item => item.key === panel.key)?.reveal ?? 0;
    if (panel.reveal <= shown) continue;
    const group = useTrees.getState().containers.find(entry => entry.views.some(view =>
      view.type === 'webview' && view.owner === panel.owner && view.id === panel.type));
    if (group) useStore.setState({ activeSidebarPanel: group.id, sidebarVisible: true });
  }
}

function makeTab(panel: WebPanel): Tab {
  const id = 'webview:' + panel.key;
  return {
    id, name: panel.title, path: id, webview: panel, language: '', content: '', savedContent: '', isUnsaved: false,
  };
}

/** Webview documents live in the main process. Only presentation metadata
 * is allowed into the workbench. Keep pinning and tab order across updates. */
export function watchWebviews() {
  const api = window.electronAPI?.ext?.webviews;
  if (!api) return;
  const closing = new Set<number>();
  let revision = -1, active = true, syncing = false;
  function accept(snapshot: WebSnapshot) {
    if (!active || snapshot.revision <= revision) return;
    revision = snapshot.revision;
    updateSidebars(snapshot.panels.filter(panel => panel.sidebar));
    const models = new Map(snapshot.panels.filter(panel => !panel.sidebar).map(panel => [panel.key, panel]));
    for (const key of closing) if (!models.has(key)) closing.delete(key);
    const text = new Map<string, WebPanel>();
    for (const panel of models.values()) {
      if (panel.editor?.mode === 'text' && !closing.has(panel.key)) text.set(panel.editor.file, panel);
    }
    const state = useStore.getState();
    const openTabs: Tab[] = [];
    let activeTabId = state.activeTabId;
    let reveal = 0;
    // A panel which asked for a column goes there without changing what the
    // other group shows.
    const placed: { id: string; target: GroupTarget; focus: boolean }[] = [];
    const place = (id: string, panel: WebPanel, shown = 0) => {
      const target = panel.reveal > shown ? columnTarget(panel.column) : undefined;
      if (target !== undefined) placed.push({ id, target, focus: !panel.preserve });
      return target !== undefined;
    };
    for (const tab of state.openTabs) {
      if (!tab.webview) {
        const next = !tab.notebook && !tab.imageDataUrl && !tab.gitDiff && !tab.extension ? text.get(tab.path) : undefined;
        if (next) {
          if (!activeTabId || (!next.preserve && next.reveal > (tab.custom?.reveal ?? 0) && next.reveal > reveal)) {
            activeTabId = tab.id;
            reveal = next.reveal;
          }
          models.delete(next.key);
        }
        openTabs.push(tab.custom === next ? tab : { ...tab, custom: next });
        continue;
      }
      const panel = models.get(tab.webview.key);
      if (!panel) continue;
      if (!place(tab.id, panel, tab.webview.reveal) &&
          panel.reveal > tab.webview.reveal && !panel.preserve && panel.reveal > reveal) {
        activeTabId = tab.id;
        reveal = panel.reveal;
      }
      openTabs.push({ ...tab, name: panel.title, webview: panel });
      models.delete(panel.key);
    }
    for (const panel of models.values()) {
      if (closing.has(panel.key)) continue;
      if (panel.editor?.mode === 'text') {
        // The user closed the document during asynchronous activation.
        closing.add(panel.key);
        void api.request({ action: 'close', key: panel.key }).catch(() => closing.delete(panel.key));
        continue;
      }
      const tab = makeTab(panel);
      openTabs.push(tab);
      if (!place(tab.id, panel) && (!activeTabId || (!panel.preserve && panel.reveal > reveal))) {
        activeTabId = tab.id;
        reveal = panel.reveal;
      }
    }
    if (activeTabId && !openTabs.some(tab => tab.id === activeTabId)) {
      const index = state.openTabs.findIndex(tab => tab.id === activeTabId);
      activeTabId = openTabs[Math.min(index, openTabs.length - 1)]?.id ?? null;
    }
    syncing = true;
    try { useStore.setState({ openTabs, activeTabId }); } finally { syncing = false; }
    for (const { id, target, focus } of placed) state.showInGroup(id, target, { move: true, focus });
  }
  /** Tells each panel its column, also while another tab covers it. */
  const places = new Map<number, string>();
  function locate({ openTabs, editorGroups, focusedGroup }: GroupView & { openTabs: Tab[] }) {
    const open = new Set<number>();
    for (const tab of openTabs) {
      const key = (tab.webview ?? tab.custom)?.key;
      if (key === undefined) continue;
      open.add(key);
      const group = editorGroups.findIndex(item => item.tabs.includes(tab.id));
      const place = { active: group === focusedGroup, column: group + 1 };
      if (places.get(key) === JSON.stringify(place)) continue;
      places.set(key, JSON.stringify(place));
      void api!.request({ action: 'state', key, ...place }).catch(() => places.delete(key));
    }
    for (const key of places.keys()) if (!open.has(key)) places.delete(key);
  }
  const stop = useStore.subscribe((state, previous) => {
    if (state.openTabs !== previous.openTabs || state.editorGroups !== previous.editorGroups ||
        state.focusedGroup !== previous.focusedGroup) locate(state);
    if (syncing || state.openTabs === previous.openTabs || state.workspacePath !== previous.workspacePath) return;
    for (const tab of previous.openTabs) {
      const panel = tab.webview ?? tab.custom;
      if (!panel || state.openTabs.some(item => item.id === tab.id)) continue;
      const key = panel.key;
      closing.add(key);
      void api.request({ action: 'close', key }).catch(() => closing.delete(key));
    }
  });
  const shortcuts = api.onShortcut((key, action) => {
    const state = useStore.getState();
    const tab = state.openTabs.find(item => (item.webview ?? item.custom)?.key === key);
    const group = tab ? groupShowing(state.editorGroups, tab.id) : -1;
    if (!tab || group < 0) return;
    if (action === 'focus') state.focusGroup(group);
    else if (action === 'close') void state.closeTab(tab.id);
    else if (action === 'save' && tab.custom) void state.saveFile(tab.id);
  });
  const listener = api.onChange(accept);
  void api.snapshot().then(accept).catch(() => {});
  return () => { active = false; stop(); listener.dispose(); shortcuts.dispose(); updateSidebars([]); };
}
