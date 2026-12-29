// ── Extension menus (renderer) ──────────────────────────────────────────
//
// Pure helpers that turn `contributes.menus` payloads into renderable
// context-menu entries. Everything is derived from the installed-extension
// payloads on demand — there is no registration state, so a disabled or
// uninstalled extension can never leave an orphaned menu item behind.
//
// Visibility is decided at open time: the caller evaluates each item's
// `when`-clause against the ContextKeyService with transient resource keys
// (`resourceExtname`, `explorerResourceIsFolder`, …) overlaid for the
// node the menu opened on.
//
// Erasable TypeScript, tested unbundled via Node type stripping.

import type { MenuParent } from '../../electron/extensions/domain/submenus';

/** Minimum payload shape needed (structural twin of InstalledExtension). */
export interface MenuContributionSource {
  id: string;
  enabled: boolean;
  displayName: string;
  commands: { command: string; title: string; category: string | null; enablement?: string | null; icon?: string }[];
  menus: { trail?: MenuParent[]; menu: string; command: string; when: string | null; group: string | null }[];
}

/** One resolved entry of a workbench menu, ready to render. */
export interface ResolvedMenuItem {
  trail?: MenuParent[];
  branch?: { id: string; items: ResolvedMenuItem[] };
  command: string;
  /** Command title (category-prefixed), falling back to the raw id. */
  title: string;
  /** Extension that contributed the item. */
  ownerId: string;
  icon?: string;
  enablement?: string;
  when: string | null;
  group: string | null;
}

// VS Code group semantics: `navigation` sorts first, then groups
// alphabetically; `name@order` sorts by the numeric suffix within a group.
export function groupRank(group: string | null): { name: string; order: number } {
  if (!group) return { name: '9_zzz_default', order: 0 };
  const at = group.lastIndexOf('@');
  const name = at > 0 ? group.slice(0, at) : group;
  const order = at > 0 ? Number(group.slice(at + 1)) : 0;
  return { name, order: Number.isFinite(order) ? order : 0 };
}

function compareMenuItems(a: ResolvedMenuItem, b: ResolvedMenuItem): number {
  const ga = groupRank(a.group);
  const gb = groupRank(b.group);
  if (ga.name !== gb.name) {
    if (ga.name === 'navigation') return -1;
    if (gb.name === 'navigation') return 1;
    return ga.name < gb.name ? -1 : 1;
  }
  // Ties keep declaration order (Array#sort is stable).
  return ga.order - gb.order;
}

/** Resolves the items every enabled extension contributes to `menuId`,
 *  with command titles looked up across ALL enabled extensions (an item
 *  may reference a command another extension declares). */
export function buildMenuItems(
  extensions: MenuContributionSource[],
  menuId: string,
): ResolvedMenuItem[] {
  const enabled = extensions.filter((ext) => ext.enabled !== false);
  const titles = new Map<string, string>();
  const definitions = new Map<string, MenuContributionSource['commands'][number]>();
  for (const ext of enabled) {
    for (const cmd of ext.commands ?? []) {
      if (titles.has(cmd.command)) continue; // first declaration wins
      definitions.set(cmd.command, cmd);
      titles.set(cmd.command, cmd.category ? `${cmd.category}: ${cmd.title}` : cmd.title);
    }
  }

  const items = enabled.flatMap((ext) =>
    (ext.menus ?? [])
      .filter((item) => item.menu === menuId)
      .map((item) => ({
        command: item.command,
        ...(item.trail && { trail: item.trail }),
        title: titles.get(item.command) ?? item.command,
        ownerId: ext.id,
        ...(definitions.get(item.command)?.icon && { icon: definitions.get(item.command)?.icon }),
        ...(definitions.get(item.command)?.enablement && { enablement: definitions.get(item.command)?.enablement ?? undefined }),
        when: item.when,
        group: item.group,
      })),
  );
  return items.sort(compareMenuItems);
}

/** Keeps the items whose `when`-clause holds right now. `match` is the
 *  ContextKeyService closure carrying the transient resource keys. */
export function filterMenuItems(
  items: ResolvedMenuItem[],
  match: (expression: string | null) => boolean,
): ResolvedMenuItem[] {
  return items.filter(item => match(item.when) && (!item.enablement || match(item.enablement)) &&
    (!item.trail || item.trail.every(parent => match(parent.when))));
}

// Keep leaves flat until after filtering. No empty or hidden branches,
// and identical local submenu ids never merge across extension owners.
export function menuTree(items: ResolvedMenuItem[]): ResolvedMenuItem[] {
  const root: ResolvedMenuItem[] = [];
  const levels = new Map<ResolvedMenuItem[], Map<string, ResolvedMenuItem[]>>();
  for (const item of items) {
    let entries = root;
    for (const parent of item.trail ?? []) {
      let groups = levels.get(entries);
      if (!groups) levels.set(entries, groups = new Map());
      const key = item.ownerId + '\0' + parent.id;
      let children = groups.get(key);
      if (!children) {
        children = [];
        groups.set(key, children);
        entries.push({
          ownerId: item.ownerId, command: '', when: parent.when, group: parent.group,
          title: parent.label, icon: parent.icon?.slice(2, -1), branch: { id: parent.id, items: children },
        });
      }
      entries = children;
    }
    entries.push(item);
  }
  const order = (entries: ResolvedMenuItem[]) => {
    entries.sort(compareMenuItems);
    for (const item of entries) if (item.branch) order(item.branch.items);
  };
  order(root);
  return root;
}

/** The `resource*` keys VS Code exposes for a file path. A leading dot is
 *  part of the name, not an extension (`.gitignore` has none). */
function resourceKeys(path: string, name: string): Record<string, unknown> {
  const dot = name.lastIndexOf('.');
  return {
    resourceScheme: /^([a-z_][a-z0-9_+.-]+):/i.exec(path)?.[1]?.toLowerCase() || 'file',
    resourcePath: path,
    resourceFilename: name,
    resourceExtname: dot > 0 ? name.slice(dot) : '',
  };
}

/** Transient context keys describing the file-tree node a context menu
 *  opened on, mirroring the VS Code names extension authors target. */
export function explorerResourceContext(node: {
  path: string;
  name: string;
  /** Forge's tree uses 'file' | 'directory'. */
  type: string;
}): Record<string, unknown> {
  const isFile = node.type === 'file';
  const keys = resourceKeys(node.path, node.name);
  return {
    ...keys,
    // A folder has no extension, whatever dots its name carries.
    resourceExtname: isFile ? keys.resourceExtname : '',
    explorerResourceIsFolder: !isFile,
  };
}

/** Context keys describing the file open in the active editor. Unlike the
 *  explorer's, these are workbench state (they change with the active tab),
 *  so the workbench publishes them into the ContextKeyService instead of
 *  overlaying them at menu-open time. Returns every key as `undefined` when
 *  no editor is open, which clears them. */
export function editorResourceContext(tab: {
  path: string | null;
  name: string;
  language?: string | null;
} | null): Record<string, unknown> {
  if (!tab || !tab.path) {
    return {
      resourceScheme: undefined,
      resourcePath: undefined,
      resourceFilename: undefined,
      resourceExtname: undefined,
      resourceLangId: undefined,
    };
  }
  return {
    ...resourceKeys(tab.path, tab.name),
    resourceLangId: tab.language ?? undefined,
  };
}
