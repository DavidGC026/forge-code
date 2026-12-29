import { create } from 'zustand';
import { useTrees } from './treeCatalog';
import type { WebPanel, WebSnapshot } from '../../electron/extensions/domain/webviews';
import type { Tab } from '../types';
import { useStore } from '../store';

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
    const state = useStore.getState();
    const openTabs: Tab[] = [];
    let activeTabId = state.activeTabId;
    let reveal = 0;
    for (const tab of state.openTabs) {
      if (!tab.webview) { openTabs.push(tab); continue; }
      const panel = models.get(tab.webview.key);
      if (!panel) continue;
      if (panel.reveal > tab.webview.reveal && !panel.preserve && panel.reveal > reveal) {
        activeTabId = tab.id;
        reveal = panel.reveal;
      }
      openTabs.push({ ...tab, name: panel.title, webview: panel });
      models.delete(panel.key);
    }
    for (const panel of models.values()) {
      if (closing.has(panel.key)) continue;
      const tab = makeTab(panel);
      openTabs.push(tab);
      if ((!panel.preserve || !activeTabId) && panel.reveal > reveal) {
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
  }
  const stop = useStore.subscribe((state, previous) => {
    if (syncing || state.openTabs === previous.openTabs) return;
    for (const tab of previous.openTabs) {
      if (!tab.webview || state.openTabs.some(item => item.id === tab.id)) continue;
      const key = tab.webview.key;
      closing.add(key);
      void api.request({ action: 'close', key }).catch(() => closing.delete(key));
    }
  });
  const listener = api.onChange(accept);
  void api.snapshot().then(accept).catch(() => {});
  return () => { active = false; stop(); listener.dispose(); updateSidebars([]); };
}
