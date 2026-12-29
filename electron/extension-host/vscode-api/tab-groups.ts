import type { DocumentRegistry } from '../document-registry';
import type { EditorState } from '../editor-registry';
import { EventEmitter, type Uri } from './primitives';
import type { OwnedEvents } from './owned-events';
import { ViewColumn } from './enums';

export class TabInputText {
  constructor(readonly uri: Uri) {}
}

type Tab = {
  label: string; group: Group; input: TabInputText;
  readonly isActive: boolean; readonly isDirty: boolean;
  readonly isPinned: boolean; isPreview: false;
};
type Group = { viewColumn: number; isActive: true; activeTab?: Tab; tabs: readonly Tab[] };
type Changes<T> = { opened: T[]; closed: T[]; changed: T[] };
type Close = (path: string, version: number) => Promise<boolean>;
type Entry = { path: string; tab: Tab; dirty: boolean; pinned: boolean };

/** One group, matching Forge's text editor layout. Entries retain their
 * identity across focus, edit and pin changes. */
export class HostTabs {
  private readonly items = new Map<string, Entry>();
  private readonly tabs = new EventEmitter<Changes<Tab>>();
  private readonly groups = new EventEmitter<Changes<Group>>();
  private readonly group: Group;
  private active?: Tab;
  private ordered: Tab[] = [];

  constructor(private documents: DocumentRegistry) {
    const view = this;
    this.group = Object.freeze({
      viewColumn: ViewColumn.One, isActive: true as const,
      get activeTab() { return view.active; },
      get tabs() { return Object.freeze([...view.ordered]); },
    });
    documents.onDidChangeTextDocument(event => this.dirty(event.document.fileName, event.document.isDirty));
    documents.onDidSaveTextDocument(doc => this.dirty(doc.fileName, doc.isDirty));
  }

  private dirty(path: string, value: boolean) {
    const item = this.items.get(path);
    if (!item || item.dirty === value) return;
    item.dirty = value;
    this.tabs.fire({ opened: [], closed: [], changed: [item.tab] });
  }

  sync(layout: EditorState[], active: string | null) {
    const before = this.active;
    const ordered: Tab[] = [], opened: Tab[] = [], closed: Tab[] = [];
    const changed = new Set<Tab>();
    const seen = new Set<string>();
    for (const { uri, pinned } of layout) {
      const doc = this.documents.get(uri);
      if (!doc || seen.has(uri)) continue;
      seen.add(uri);
      let item = this.items.get(uri);
      if (!item) {
        const view = this;
        const entry: Entry = {
          path: uri, dirty: doc.isDirty, pinned: pinned === true,
          tab: Object.freeze({
            label: doc.uri.path.split('/').pop() || uri,
            input: new TabInputText(doc.uri), group: this.group, isPreview: false as const,
            get isActive() { return view.active === entry.tab; },
            get isDirty() { return entry.dirty; },
            get isPinned() { return entry.pinned; },
          }),
        };
        item = entry;
        this.items.set(uri, item);
        opened.push(item.tab);
      } else if (item.pinned !== (pinned === true) || item.dirty !== doc.isDirty) {
        item.pinned = pinned === true;
        item.dirty = doc.isDirty;
        changed.add(item.tab);
      }
      ordered.push(item.tab);
    }
    for (const [path, item] of this.items) {
      if (seen.has(path)) continue;
      closed.push(item.tab);
      this.items.delete(path);
    }
    const reordered = !opened.length && !closed.length && ordered.some((tab, i) => tab !== this.ordered[i]);
    this.ordered = ordered;
    this.active = active ? this.items.get(active)?.tab : undefined;
    if (before !== this.active) {
      if (before && !closed.includes(before)) changed.add(before);
      if (this.active && !opened.includes(this.active)) changed.add(this.active);
    }
    if (opened.length || closed.length || changed.size)
      this.tabs.fire({ opened, closed, changed: [...changed] });
    if (before !== this.active || reordered || opened.length || closed.length)
      this.groups.fire({ opened: [], closed: [], changed: [this.group] });
  }

  api(owner: string, events: OwnedEvents, close: Close) {
    return {
      all: Object.freeze([this.group]), activeTabGroup: this.group,
      onDidChangeTabs: events.wrap(owner, this.tabs.event),
      onDidChangeTabGroups: events.wrap(owner, this.groups.event),
      close: async (target: unknown) => {
        const values = Array.isArray(target) ? target : [target];
        const selected = new Set(values.flatMap(value => value === this.group ? this.ordered : [value]));
        const items = [...this.items.values()].filter(entry => selected.has(entry.tab));
        if (items.length !== selected.size || items.some(item => item.dirty || item.pinned)) return false;
        for (const item of items) {
          const doc = this.documents.get(item.path);
          if (!doc || doc.isDirty || this.items.get(item.path) !== item || !await close(item.path, doc.version)) return false;
        }
        return true;
      },
    };
  }

  dispose() {
    this.items.clear();
    this.ordered = [];
    this.active = undefined;
    this.tabs.dispose();
    this.groups.dispose();
  }
}
