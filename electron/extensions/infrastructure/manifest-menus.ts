import type { ExtensionMenuItemManifest } from '../domain/extension-manifest';
import { maxDepth, readParent, type MenuParent } from '../domain/submenus';

type RecordLike = Record<string, unknown>;
function records(raw: unknown): RecordLike[] {
  const items = Array.isArray(raw) ? raw : [raw];
  return items.filter(item => item && typeof item === 'object' && !Array.isArray(item));
}

export function normalizeMenus(contributes: RecordLike) {
  const menus = new Map<string, RecordLike[]>();
  const definitions = new Map<string, MenuParent>();
  for (const definition of records(contributes.submenus)) {
    const parent = readParent(definition);
    if (parent && !definitions.has(parent.id)) definitions.set(parent.id, parent);
  }
  if (contributes.menus && typeof contributes.menus === 'object') {
    for (const [name, raw] of Object.entries(contributes.menus)) {
      if (name.trim() && name.length <= 256) menus.set(name.trim(), records(raw));
    }
  }

  // A small manifest can repeat a shared branch exponentially. Bound the
  // traversal and expanded representation as well as its depth.
  let remaining = 16_384, budget = 2 * 1024 * 1024;
  const out: ExtensionMenuItemManifest[] = [];
  function visit(root: string, menu: string, trail: MenuParent[]) {
    for (const item of menus.get(menu) ?? []) {
      if (--remaining < 0 || budget <= 0) return;
      const when = typeof item.when === 'string' && item.when.trim() ? item.when : null;
      const group = typeof item.group === 'string' && item.group.trim() ? item.group.trim() : null;
      if (typeof item.command === 'string' && item.command.trim()) {
        const leaf = { menu: root, command: item.command.trim(), when, group, ...(trail.length ? { trail } : {}) };
        budget -= JSON.stringify(leaf).length;
        if (budget >= 0) out.push(leaf);
      } else if (typeof item.submenu === 'string' && trail.length < maxDepth) {
        const definition = definitions.get(item.submenu.trim());
        if (!definition || trail.some(parent => parent.id === definition.id)) continue;
        const parent = readParent({ ...definition, when: item.when, group: item.group });
        if (parent) visit(root, parent.id, [...trail, parent]);
      }
    }
  }
  for (const menu of menus.keys()) {
    if (!definitions.has(menu)) visit(menu, menu, []);
  }
  return out;
}
