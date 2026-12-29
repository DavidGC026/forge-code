import { create } from 'zustand';
import type { TreeAction, TreeSnapshot, TreeViewInfo } from '../../electron/extensions/domain/trees';
import type { SidebarPanel } from '../types';
import { contextKeys } from './contextKeys';

type Container = { id: SidebarPanel; title: string; views: TreeViewInfo[]; custom: boolean };
const builtin = new Map<string, SidebarPanel>([
  ['explorer', 'explorer'], ['scm', 'git'], ['debug', 'debug'], ['extensions', 'extensions'],
]);
export const useTrees = create<{ containers: Container[] }>(() => ({ containers: [] }));

function rebuild(snapshot: TreeSnapshot) {
  const groups = new Map<SidebarPanel, Container>();
  for (const view of snapshot.views) {
    if (!contextKeys.match(view.when, { view: view.id, viewContainer: view.container })) continue;
    const panel = builtin.get(view.container);
    const id: SidebarPanel = panel ?? ('view:' + view.owner + '/' + view.container) as SidebarPanel;
    const group: Container = groups.get(id) ?? {
      id, title: view.containerName ?? view.name, views: [], custom: !panel,
    };
    group.views.push(view);
    groups.set(id, group);
  }
  const containers = [...groups.values()];
  for (const group of containers) group.views.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  useTrees.setState({ containers });
}

export function watchTrees() {
  const api = window.electronAPI?.ext?.trees;
  if (!api) return;
  let current: TreeSnapshot = { revision: -1, views: [] };
  let active = true;
  const accept = (snapshot: TreeSnapshot) => {
    if (!active || current.revision >= snapshot.revision) return;
    current = snapshot;
    rebuild(current);
  };
  const stopKeys = contextKeys.onDidChange(() => { if (current.views.length) rebuild(current); });
  const subscription = api.onChange(accept);
  void api.snapshot().then(accept).catch(() => undefined);
  return () => { active = false; stopKeys(); subscription.dispose(); };
}

export async function treeRequest({ key, revision }: TreeViewInfo, action: TreeAction) {
  try { return await window.electronAPI.ext.trees.request({ key, revision, ...action }); }
  catch { return null; }
}
