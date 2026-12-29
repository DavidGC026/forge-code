import { create } from 'zustand';
import { inMount, type MountSnapshot, type MountedFile } from '../../electron/extensions/domain/virtual-files';
import { useStore } from '../store';
import { cleanIpcError } from '../store/utils/ipcError';
import type { Tab } from '../types';
import { documentSyncService } from './registry';
import { detachedTabs, mountedTab, refreshedTab } from './mountedTabs';

export const useMounts = create<MountSnapshot>(() => ({ revision: -1, folders: [], available: [] }));

export async function readMountedTab(uri: string) {
  const api = window.electronAPI.ext.mounts;
  const first = (await api.snapshot()).folders.find(root => inMount(root.uri, uri));
  if (!first) throw new Error('La carpeta virtual ya no está disponible.');
  const file = await api.request({ key: first.key, uri, action: 'read' });
  const current = (await api.snapshot()).folders.find(root => root.key === first.key);
  if (!current) throw new Error('Se desconectó la carpeta al abrir el archivo.');
  if (current.stamp !== first.stamp) {
    const next = await api.request({ key: first.key, uri, action: 'read' });
    return mountedTab(next, current);
  }
  return mountedTab(file, first);
}

type Root = MountSnapshot['folders'][number];
const pending = new Set<string>();

async function refresh(tab: Tab, root: Root) {
  const state = useStore.getState();
  if (tab.isUnsaved || !tab.mounted || tab.mounted.disconnected || pending.has(tab.id)) return;
  pending.add(tab.id);
  const original = tab.savedContent;
  let result: MountedFile | string;
  try {
    result = await window.electronAPI.ext.mounts.request({ action: 'read', key: root.key, uri: tab.path });
  } catch (error) { result = cleanIpcError((error as Error).message); }
  pending.delete(tab.id);
  const current = useStore.getState().openTabs.find(item => item.id === tab.id);
  const now = useMounts.getState().folders.find(folder => folder.key === root.key);
  if (!now || !current || current.mounted?.disconnected || current.isUnsaved || current.savedContent !== original ||
      state.workspacePath !== useStore.getState().workspacePath) return;
  if (now.stamp > root.stamp) return void refresh(current, now);
  const next = refreshedTab(current, root.stamp, result);
  if (next !== current) {
    useStore.setState(state => ({ openTabs: state.openTabs.map(item => item === current ? next : item) }));
    if (next.content !== current.content) {
      documentSyncService.change(next.path, next.content, false);
      documentSyncService.flush(next.path);
    }
  }
}

export async function refreshFolder(key: number) {
  const root = useMounts.getState().folders.find(item => item.key === key);
  if (!root) return;
  for (const tab of useStore.getState().openTabs) if (tab.mounted?.key === key) await refresh(tab, root);
}

export function watchMounts() {
  const api = window.electronAPI?.ext?.mounts;
  if (!api) return;
  let subscribed = true;
  const accept = (snapshot: MountSnapshot) => {
    if (!subscribed || snapshot.revision <= useMounts.getState().revision) return;
    useMounts.setState(snapshot);
    const state = useStore.getState();
    const next = detachedTabs(state.openTabs, state.activeTabId, snapshot.folders);
    if (next) {
      for (const tab of state.openTabs) {
        if (!tab.mounted || tab.mounted.disconnected || next.openTabs.includes(tab)) continue;
        state.cancelAutoSave(tab.id);
        documentSyncService.close(tab.path);
      }
      useStore.setState(next);
    }
    for (const tab of next?.openTabs ?? state.openTabs) {
      if (!tab.mounted || tab.mounted.disconnected) continue;
      const root = snapshot.folders.find(item => item.key === tab.mounted!.key);
      if (root && tab.mounted.stamp < root.stamp) void refresh(tab, root);
    }
  };
  const subscription = api.onChange(accept);
  api.snapshot().then(accept).catch(() => {});
  return () => { subscribed = false; subscription.dispose(); };
}
