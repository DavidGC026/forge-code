/** The command remains the leaf authorized by the original root menu.
 * Ancestors are presentation data, never synthetic command identifiers. */
export type MenuParent = {
  id: string; label: string; when: string | null; group: string | null; icon?: string;
};
export const maxDepth = 5;

export function readParent(value: unknown): MenuParent | undefined {
  const item = value as Partial<MenuParent>;
  if (!item || typeof item.id !== 'string' || !/^[\w.-]{1,160}$/.test(item.id) ||
      typeof item.label !== 'string' || !item.label.trim() || item.label.length > 256 ||
      /[\x00-\x1f]/.test(item.label) ||
      (item.group != null && (typeof item.group !== 'string' || item.group.length > 256)) ||
      (item.when != null && (typeof item.when !== 'string' || item.when.length > 2048))) return;
  const icon = typeof item.icon === 'string' ? /^\$\(([\w-]{1,128})\)$/.exec(item.icon)?.[1] : undefined;
  return {
    id: item.id, label: item.label.trim(), when: item.when?.trim() || null, group: item.group?.trim() || null,
    ...(icon ? { icon: '$(' + icon + ')' } : {}),
  };
}

export function readMenuTrail(raw: unknown): MenuParent[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > maxDepth) return;
  const trail: MenuParent[] = [];
  for (const item of raw) {
    const parent = readParent(item);
    if (!parent || trail.some(existing => existing.id === parent.id)) return;
    trail.push(parent);
  }
  return trail;
}
