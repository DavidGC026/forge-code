import type { DocumentRegistry } from '../document-registry';
import type { EditorState } from '../editor-registry';
import { EventEmitter } from './primitives';
import type { PanelTab } from '../../extensions/domain/editor-tabs';
import { TabInputText, TabInputWebview, TabInputCustom, TabInputNotebook, TabInputTextDiff } from './tab-inputs';
import { resourceUri } from './resource-uri';
import type { OwnedEvents } from './owned-events';
import { ViewColumn } from './enums';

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
type Group = { viewColumn: number; isActive: true; activeTab?: Tab; tabs: readonly Tab[] };
type Changes<T> = { opened: T[]; closed: T[]; changed: T[] };
type Close = (path: string, version: number) => Promise<boolean>;
type Entry = { label: string; path: string; panel?: string; tab: Tab; dirty: boolean; pinned: boolean };

/** One group, matching Forge's editor layout. Entries retain their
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
    for (const { uri, pinned, panel } of layout) {
      const doc = panel ? undefined : this.documents.get(uri);
      if ((!doc && !panel) || seen.has(uri)) continue;
      let input: ReturnType<typeof panelInput> | undefined;
      if (panel) {
        try { input = panelInput(panel); }
        catch { continue; } // Malformed resource URIs cannot interrupt the other tabs.
      }
      seen.add(uri);
      const label = panel?.label || doc?.uri.path.split('/').pop() || uri;
      const dirty = panel ? panel.dirty : doc!.isDirty;
      const identity = panel && JSON.stringify({ ...panel, label: undefined, dirty: undefined });
      let item = this.items.get(uri);
      if (item && item.panel !== identity) {
        closed.push(item.tab);
        this.items.delete(uri);
        item = undefined;
      }
      if (!item) {
        const view = this;
        const entry: Entry = {
          path: uri, panel: identity, dirty, label, pinned: pinned === true,
          tab: Object.freeze({
            get label() { return entry.label; },
            input: input ?? new TabInputText(doc!.uri), group: this.group, isPreview: false as const,
            get isActive() { return view.active === entry.tab; },
            get isDirty() { return entry.dirty; },
            get isPinned() { return entry.pinned; },
          }),
        };
        item = entry;
        this.items.set(uri, item);
        opened.push(item.tab);
      } else if (item.pinned !== (pinned === true) || item.dirty !== dirty || item.label !== label) {
        item.pinned = pinned === true;
        item.dirty = dirty;
        item.label = label;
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
        if (items.length !== selected.size || items.some(item => item.panel || item.dirty || item.pinned)) return false;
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
