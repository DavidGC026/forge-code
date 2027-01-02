/** Documents are stored once, in `openTabs`. A group only says which of them
 * it shows, so the same file in both groups shares text and unsaved state. */
export type EditorGroup = { id: number; tabs: string[]; active: string | null };
export type GroupTarget = number | 'other';
type GroupTab = { id: string; webview?: unknown; notebook?: unknown; custom?: unknown };
export type GroupView = {
  openTabs: readonly GroupTab[]; activeTabId: string | null; editorGroups: EditorGroup[]; focusedGroup: number;
};
export type GroupPatch = Pick<GroupView, 'activeTabId' | 'editorGroups' | 'focusedGroup'>;

export const firstGroup = (): EditorGroup[] => [{ id: 1, tabs: [], active: null }];
/** These tabs own a live surface which cannot be drawn twice. */
export const singleView = (tab: GroupTab) => !!(tab.webview || tab.notebook || tab.custom);

/** The group which is showing this tab now, or -1. */
export const groupShowing = (groups: readonly EditorGroup[], id: string) => groups.findIndex(group => group.active === id);

/** `vscode.ViewColumn`: -2 is beside and -1 the active group. */
export function columnTarget(column: unknown): GroupTarget | undefined {
  if (column === -2) return 'other';
  return typeof column === 'number' && column >= 1 ? Math.min(column, 2) - 1 : undefined;
}

/** The tab which takes the place of one that leaves the group. */
function successor(before: string[], leaving: string, rest: string[]) {
  const index = before.slice(0, before.indexOf(leaving)).filter(id => rest.includes(id)).length;
  return rest[Math.min(index, rest.length - 1)] ?? null;
}
function without(group: EditorGroup, ids: readonly string[]): EditorGroup {
  const tabs = group.tabs.filter(id => !ids.includes(id));
  const active = group.active && ids.includes(group.active) ? successor(group.tabs, group.active, tabs) : group.active;
  return { ...group, tabs, active };
}
function same(one: EditorGroup, other?: EditorGroup) {
  return !!other && one.id === other.id && one.active === other.active && one.tabs.length === other.tabs.length &&
    one.tabs.every((id, index) => id === other.tabs[index]);
}

/** Keeps the groups in step with every writer of `openTabs` and
 * `activeTabId`. Most of them predate the groups and know only those two:
 * - a new document appears in the focused group,
 * - activating a document moves the focus to a group which shows it,
 * - closing the active one continues with its neighbour in the same group,
 * - a group without documents disappears. */
export function reconcileGroups(before: GroupView, after: GroupView): GroupPatch {
  const ids = after.openTabs.map(tab => tab.id);
  const old = before.openTabs.map(tab => tab.id);
  // Renaming a file, or opening it with another editor, replaces a tab in place.
  const replaced = new Map<string, string>();
  if (before.openTabs !== after.openTabs && ids.length === old.length) ids.forEach((id, index) => {
    if (id !== old[index] && !old.includes(id) && !ids.includes(old[index])) replaced.set(old[index], id);
  });
  const current = (id: string) => replaced.get(id) ?? id;

  const source = after.editorGroups.length ? after.editorGroups : firstGroup();
  let focused = Math.max(0, Math.min(after.focusedGroup, source.length - 1));
  const members = source.map(group => new Set(group.tabs.map(current)));
  for (const id of ids) if (!members.some(group => group.has(id))) members[focused].add(id);
  for (const tab of after.openTabs) if (singleView(tab)) {
    const keeper = members[focused].has(tab.id) ? focused : members.findIndex(group => group.has(tab.id));
    members.forEach((group, index) => { if (index !== keeper) group.delete(tab.id); });
  }
  let groups = source.map((group, index): EditorGroup => {
    const tabs = ids.filter(id => members[index].has(id));
    const active = group.active && current(group.active);
    return { id: group.id, tabs, active: !active || tabs.includes(active) ? active : successor(group.tabs.map(current), active, tabs) };
  });

  let wanted = after.activeTabId;
  const split = groups.length > 1;
  if (split) {
    const closed = before.activeTabId !== null && !ids.includes(current(before.activeTabId));
    const fallback = closed && wanted !== null && old.includes(wanted);
    const moved = after.focusedGroup !== before.focusedGroup && wanted === before.activeTabId;
    if (fallback || moved || wanted === null || !ids.includes(wanted)) wanted = groups[focused].active;
    else if (!groups[focused].tabs.includes(wanted)) focused = groups.findIndex(group => group.tabs.includes(wanted!));
  }
  groups[focused].active = wanted !== null && groups[focused].tabs.includes(wanted) ? wanted : null;
  if (split && groups.some(group => !group.tabs.length)) {
    const kept = groups.filter(group => group.tabs.length);
    const index = kept.indexOf(groups[focused]);
    groups = kept.length ? kept : [{ ...groups[0], active: null }];
    focused = Math.max(0, index);
    wanted = groups[focused].active;
  }
  const unchanged = groups.length === after.editorGroups.length && groups.every((group, index) => same(group, after.editorGroups[index]));
  return {
    activeTabId: wanted, focusedGroup: focused,
    editorGroups: unchanged ? after.editorGroups : groups.map(group => after.editorGroups.find(item => same(group, item)) ?? group),
  };
}

type Placement = { move?: boolean; focus?: boolean };
/** Shows an open document in a group, creating the second one if needed.
 * Returns nothing when the result would leave the first group empty. */
export function placeTab(view: GroupView, id: string, target: GroupTarget, { move, focus = true }: Placement = {}): GroupPatch | undefined {
  const tab = view.openTabs.find(item => item.id === id);
  if (!tab) return;
  const { focusedGroup } = view;
  const groups = view.editorGroups.slice();
  const index = target === 'other' ? (groups.length > 1 ? 1 - focusedGroup : 1) : Math.max(0, Math.min(target, 1));
  const leaves = move || singleView(tab);
  if (index >= groups.length) {
    if (leaves && groups[0].tabs.length < 2) return;
    groups.push({ id: groups[0].id === 1 ? 2 : 1, tabs: [], active: null });
  }
  if (leaves) groups.forEach((group, i) => { if (i !== index) groups[i] = without(group, [id]); });
  const destination = groups[index];
  const shown = new Set([...destination.tabs, id]);
  groups[index] = { ...destination, active: id, tabs: view.openTabs.map(item => item.id).filter(item => shown.has(item)) };
  const focused = focus ? index : focusedGroup;
  return { editorGroups: groups, focusedGroup: focused, activeTabId: groups[focused].active };
}

/** Takes documents out of one group without closing them. */
export function removeViews(view: GroupView, index: number, ids: readonly string[]): GroupPatch {
  const editorGroups = view.editorGroups.map((group, i) => i === index ? without(group, ids) : group);
  return { editorGroups, focusedGroup: view.focusedGroup, activeTabId: editorGroups[view.focusedGroup]?.active ?? null };
}

export function joinGroups(view: GroupView): GroupPatch {
  const group = view.editorGroups[view.focusedGroup];
  return { focusedGroup: 0, activeTabId: group.active,
    editorGroups: [{ id: group.id, active: group.active, tabs: view.openTabs.map(tab => tab.id) }] };
}
