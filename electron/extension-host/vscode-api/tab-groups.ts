import type { DocumentRegistry } from '../document-registry';
import type { EditorState } from '../editor-registry';
import { EventEmitter } from './primitives';
import type { PanelTab } from '../../extensions/domain/editor-tabs';
import { TabInputText, TabInputWebview, TabInputCustom, TabInputNotebook, TabInputTextDiff } from './tab-inputs';
import { resourceUri } from './resource-uri';
import type { OwnedEvents } from './owned-events';

export { TabInputText };

function panelInput(panel: PanelTab) {
  if (panel.kind === 'webview') return new TabInputWebview(panel.type);
  const file = resourceUri(panel.file);
  if (panel.kind === 'diff') {
    const ref = (id: string) => file.with({ scheme: 'git', query: 'ref=' + encodeURIComponent(id) });
    return new TabInputTextDiff(ref(panel.base), panel.modified ? ref(panel.modified) : file);
  }
  return panel.kind === 'custom' ? new TabInputCustom(file, panel.type) : new TabInputNotebook(file, panel.type);
}

type Tab = {
  label: string; group: Group; input: TabInputText | ReturnType<typeof panelInput>;
  readonly isActive: boolean; readonly isDirty: boolean;
  readonly isPinned: boolean; isPreview: false;
};
type Group = { readonly viewColumn: number; readonly isActive: boolean; readonly activeTab?: Tab; readonly tabs: readonly Tab[] };
type Changes<T> = { opened: T[]; closed: T[]; changed: T[] };
type Close = (path: string, version: number, viewColumn: number) => Promise<boolean>;
type Entry = { label: string; path: string; panel?: string; tab: Tab; dirty: boolean; pinned: boolean; column: number };
type Column = { group: Group; tabs: Tab[]; active?: Tab };

const columns = [1, 2];

/** Up to two groups, matching Forge's editor area. Entries retain their
 * identity across focus, edit, pin and group changes. */
export class HostTabs {
  private items: Entry[] = [];
  private readonly tabs = new EventEmitter<Changes<Tab>>();
  private readonly groups = new EventEmitter<Changes<Group>>();
  private readonly views: Column[];
  private focused = 1;

  constructor(private documents: DocumentRegistry) {
    const owner = this;
    this.views = columns.map(column => {
      const view: Column = {
        tabs: [],
        group: Object.freeze({
          viewColumn: column,
          get isActive() { return owner.focused === column; },
          get activeTab() { return view.active; },
          get tabs() { return Object.freeze([...view.tabs]); },
        }),
      };
      return view;
    });
    documents.onDidChangeTextDocument(event => this.dirty(event.document.fileName, event.document.isDirty));
    documents.onDidSaveTextDocument(doc => this.dirty(doc.fileName, doc.isDirty));
  }

  private dirty(path: string, value: boolean) {
    const items = this.items.filter(item => item.path === path && item.dirty !== value);
    for (const item of items) item.dirty = value;
    if (items.length) this.tabs.fire({ opened: [], closed: [], changed: items.map(item => item.tab) });
  }

  private entry(path: string, column: number, input: Tab['input'], panel?: string): Entry {
    const { views } = this;
    const entry: Entry = {
      path, panel, column, dirty: false, pinned: false, label: path,
      tab: Object.freeze({
        input, isPreview: false as const,
        get label() { return entry.label; },
        get group() { return views[entry.column - 1].group; },
        get isActive() { return views[entry.column - 1].active === entry.tab; },
        get isDirty() { return entry.dirty; },
        get isPinned() { return entry.pinned; },
      }),
    };
    return entry;
  }

  /** The existing tab for a layout entry. One which moved to the other
   * group is the same tab, unless that group already has its own. */
  private reuse(path: string, column: number, panel: string | undefined, layout: EditorState[], taken: Set<Entry>) {
    const same = this.items.filter(item => item.path === path && item.panel === panel && !taken.has(item));
    return same.find(item => item.column === column) ??
      same.find(item => !layout.some(state => state.uri === path && columnOf(state) === item.column));
  }

  sync(layout: EditorState[], active: string | null) {
    const before = this.views.map(view => ({ active: view.active, tabs: view.tabs }));
    const focusedBefore = this.focused;
    const opened: Tab[] = [], changed = new Set<Tab>(), taken = new Set<Entry>(), seen = new Set<string>();
    const next = columns.map((): { tabs: Tab[]; active?: Tab } => ({ tabs: [] }));
    for (const state of layout) {
      const { uri, pinned, panel } = state;
      const column = columnOf(state);
      const doc = panel ? undefined : this.documents.get(uri);
      if ((!doc && !panel) || seen.has(column + uri)) continue;
      const identity = panel && JSON.stringify({ ...panel, label: undefined, dirty: undefined });
      let item = this.reuse(uri, column, identity, layout, taken);
      const known = !!item;
      if (!item) {
        try { item = this.entry(uri, column, panel ? panelInput(panel) : new TabInputText(doc!.uri), identity); }
        catch { continue; } // Malformed resource URIs cannot interrupt the other tabs.
      }
      seen.add(column + uri);
      taken.add(item);
      const now = {
        column, pinned: pinned === true, dirty: panel ? panel.dirty : doc!.isDirty,
        label: panel?.label || doc?.uri.path.split('/').pop() || uri,
      };
      if (!known) opened.push(item.tab);
      else if (item.column !== now.column || item.pinned !== now.pinned || item.dirty !== now.dirty || item.label !== now.label)
        changed.add(item.tab);
      Object.assign(item, now);
      const view = next[column - 1];
      view.tabs.push(item.tab);
      // A layout without groups only says which document has the focus.
      if (state.active || (uri === active && !layout.some(entry => entry.active))) view.active = item.tab;
      if (state.focused) this.focused = column;
    }
    const closed = this.items.filter(item => !taken.has(item)).map(item => item.tab);
    this.items = [...taken];
    if (!next[this.focused - 1].tabs.length) this.focused = 1;
    const groups: Changes<Group> = { opened: [], closed: [], changed: [] };
    this.views.forEach((view, index) => {
      const old = before[index];
      Object.assign(view, { active: undefined }, next[index]);
      for (const tab of old.active === view.active ? [] : [old.active, view.active])
        if (tab && !closed.includes(tab) && !opened.includes(tab)) changed.add(tab);
      // The first group always exists, even without documents.
      if (index && !!old.tabs.length !== !!view.tabs.length) (view.tabs.length ? groups.opened : groups.closed).push(view.group);
      else if (old.active !== view.active || old.tabs.length !== view.tabs.length || old.tabs.some((tab, i) => tab !== view.tabs[i]) ||
        (focusedBefore === index + 1) !== (this.focused === index + 1)) groups.changed.push(view.group);
    });
    if (opened.length || closed.length || changed.size) this.tabs.fire({ opened, closed, changed: [...changed] });
    if (groups.opened.length || groups.closed.length || groups.changed.length) this.groups.fire(groups);
  }

  api(owner: string, events: OwnedEvents, close: Close) {
    const view = this;
    return {
      get all() { return Object.freeze(view.views.filter((item, index) => !index || item.tabs.length).map(item => item.group)); },
      get activeTabGroup() { return view.views[view.focused - 1].group; },
      onDidChangeTabs: events.wrap(owner, this.tabs.event),
      onDidChangeTabGroups: events.wrap(owner, this.groups.event),
      close: async (target: unknown) => {
        const values = Array.isArray(target) ? target : [target];
        const selected = new Set(values.flatMap(value => this.views.find(item => item.group === value)?.tabs ?? [value]));
        const items = this.items.filter(entry => selected.has(entry.tab));
        if (items.length !== selected.size || items.some(item => item.panel || item.dirty || item.pinned)) return false;
        for (const item of items) {
          const doc = this.documents.get(item.path);
          if (!doc || doc.isDirty || !this.items.includes(item) || !await close(item.path, doc.version, item.column)) return false;
        }
        return true;
      },
    };
  }

  dispose() {
    this.items = [];
    for (const view of this.views) Object.assign(view, { tabs: [], active: undefined });
    this.tabs.dispose();
    this.groups.dispose();
  }
}

function columnOf(state: EditorState) { return state.viewColumn === 2 ? 2 : 1; }
