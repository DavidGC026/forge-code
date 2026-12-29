import { getLanguageFromPath, type Tab } from '../types.ts';
import { virtualName } from '../../electron/extensions/domain/virtual-documents.ts';
import type { MountedFile, MountSnapshot } from '../../electron/extensions/domain/virtual-files';

type Root = MountSnapshot['folders'][number];

export function mountedTab(file: MountedFile, folder: Root): Tab {
  const { uri, content, writable, key, owner } = file;
  const name = virtualName(uri);
  return {
    id: 'mount:' + key + ':' + uri, path: uri, content, savedContent: content, name,
    language: getLanguageFromPath(name), isUnsaved: false,
    mounted: { key, owner, writable, stamp: folder.stamp },
  };
}

/** A different key means a different grant even if the URI did not
 * change. Detached drafts must not be mirrored to a new provider. */
export function detachedTabs(tabs: Tab[], active: string | null, folders: Root[]) {
  let removed = false;
  const openTabs: Tab[] = [];
  for (const tab of tabs) {
    const info = tab.mounted;
    if (!info || info.disconnected || folders.some(folder => folder.key === info.key && folder.owner === info.owner)) {
      openTabs.push(tab);
      continue;
    }
    removed = true;
    if (tab.isUnsaved) {
      openTabs.push({ ...tab, path: 'forge-draft:/' + info.key + '/' + encodeURIComponent(tab.path),
        mounted: { ...info, disconnected: tab.path, writable: false, error: undefined } });
    }
  }
  if (!removed) return;
  const activeTabId = openTabs.some(tab => tab.id === active) ? active :
    openTabs[Math.min(openTabs.length - 1, Math.max(0, tabs.findIndex(tab => tab.id === active)))]?.id ?? null;
  return { openTabs, activeTabId };
}

export function refreshedTab(tab: Tab, stamp: number, result: MountedFile | string) {
  const info = tab.mounted;
  if (!info || info.disconnected || info.stamp > stamp || tab.isUnsaved) return tab;
  if (typeof result === 'string') return { ...tab, mounted: { ...info, stamp, error: result } };
  if (info.key !== result.key || info.owner !== result.owner || tab.path !== result.uri) return tab;
  return { ...tab, content: result.content, savedContent: result.content,
    mounted: { ...info, stamp, error: undefined, writable: result.writable } };
}
