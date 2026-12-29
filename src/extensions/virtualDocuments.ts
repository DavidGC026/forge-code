import { getLanguageFromPath, type Tab } from '../types.ts';
import type { VirtualPresentation } from '../../electron/extensions/domain/virtual-documents';

/** A refresh can update an existing tab, never reopen a closed one. */
export function virtualTabs(tabs: Tab[], active: string | null, path: string, update: VirtualPresentation,
  preserve: boolean) {
  const { key, owner, revision } = update;
  const previous = tabs.find(tab => tab.path === path);
  if (previous && (!previous.virtual || previous.virtual.key !== key ||
    previous.virtual.owner !== owner || previous.virtual.revision > revision)) return;
  if (!previous && update.action !== 'open') return;
  if (update.action === 'close') {
    const openTabs = tabs.filter(tab => tab !== previous);
    const index = tabs.indexOf(previous!);
    const activeTabId = previous!.id === active ? openTabs[Math.min(index, openTabs.length - 1)]?.id ?? null : active;
    return { openTabs, activeTabId };
  }
  const tab: Tab = {
    ...previous, id: 'virtual:' + key, virtual: { owner, key, revision }, path,
    content: update.content, savedContent: update.content, name: update.name,
    language: getLanguageFromPath(update.name), isUnsaved: false,
  };
  return {
    openTabs: previous ? tabs.map(item => item === previous ? tab : item) : [...tabs, tab],
    activeTabId: active && (preserve || update.action === 'change') ? active : tab.id,
  };
}
