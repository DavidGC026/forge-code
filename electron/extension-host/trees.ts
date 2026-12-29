import {
  readOptions, type HostTreeReveal, type HostTreeRequest, type TreeChange, type TreeOptions, type TreeResponse,
} from '../extensions/domain/trees';
import { asExtension } from './owner';
import { TreeData } from './tree-data';
import { Disposable, EventEmitter } from './vscode-api/primitives';
import type { TreeDataProvider, TreeViewOptions } from './vscode-api/tree-item';

type Ports = {
  reveal?(owner: string, request: HostTreeReveal): Promise<unknown>;
  send(owner: string, change: TreeChange): Promise<unknown>;
  execute(command: string, args: unknown[]): Promise<unknown>;
  owns(owner: string, command: string): boolean;
  warn(owner: string, text: string): void;
};

class HostView {
  private visible = false;
  private disposed = false;
  private revision = 1;
  private nextUpdate = false;
  private pendingRefresh = false;
  private selection: unknown[] = [];
  private data: TreeData;
  private watch?: Disposable;
  private state: TreeOptions;
  private readonly visibility = new EventEmitter<{ visible: boolean }>();
  private readonly selected = new EventEmitter<{ selection: unknown[] }>();
  private readonly expansion = new EventEmitter<{ element: unknown }>();
  private readonly collapse = new EventEmitter<{ element: unknown }>();
  private readonly checked = new EventEmitter<{ items: [unknown, number][] }>();

  constructor(readonly owner: string, readonly id: string, readonly provider: number,
    private options: TreeViewOptions, private ports: Ports, private remove: () => void) {
    this.data = new TreeData(options.treeDataProvider, options.manageCheckboxStateManually);
    this.state = { multi: !!options.canSelectMany, collapseAll: !!options.showCollapseAll };
  }

  open() {
    const view = this;
    this.watch = this.options.treeDataProvider.onDidChangeTreeData?.(() => this.refresh());
    this.notify('register');
    return {
      onDidChangeVisibility: this.visibility.event,
      onDidChangeSelection: this.selected.event,
      onDidExpandElement: this.expansion.event,
      onDidCollapseElement: this.collapse.event,
      onDidChangeCheckboxState: this.checked.event,
      reveal: (element: unknown, options?: { focus?: boolean; select?: boolean; expand?: boolean | number }) =>
        this.reveal(element, options),
      get selection() { return view.selection.slice(); },
      get visible() { return view.visible; },
      get title() { return view.state.title; },
      set title(value) { view.update({ title: value }); },
      get message() { return view.state.message; },
      set message(value) { view.update({ message: value }); },
      get description() { return view.state.description; },
      set description(value) { view.update({ description: value }); },
      get badge() { return view.state.badge; },
      set badge(value) { view.update({ badge: value }); },
      dispose: () => this.dispose(),
    };
  }

  private async reveal(element: unknown, options?: { focus?: boolean; select?: boolean; expand?: boolean | number }) {
    const data = this.data;
    const path = await data.pathFor(element);
    if (!path || this.disposed || this.data !== data) throw new Error('No se pudo localizar el elemento en la vista.');
    const count = Number(options?.expand ?? 0);
    const ok = await this.ports.reveal?.(this.owner, {
      id: this.id, revision: this.revision, provider: this.provider, path,
      select: options?.select !== false, focus: options?.focus === true,
      expand: Number.isFinite(count) ? Math.max(0, Math.min(3, Math.trunc(count))) : 0,
    });
    if (!ok || this.disposed || this.data !== data) throw new Error('La vista ya no está disponible.');
  }

  private notify(kind: Exclude<TreeChange['kind'], 'checks'>) {
    const change: TreeChange = {
      kind, id: this.id, provider: this.provider, revision: this.revision, options: readOptions(this.state),
    };
    void this.ports.send(this.owner, change).catch(() => {
      if (!this.disposed) this.ports.warn(this.owner, 'No se pudo comunicar la vista ' + this.id);
    });
  }

  private update(changes: TreeOptions) {
    Object.assign(this.state, changes);
    if (this.nextUpdate) return;
    this.nextUpdate = true;
    queueMicrotask(() => {
      this.nextUpdate = false;
      if (!this.disposed) this.notify('update');
    });
  }

  private refresh() {
    if (this.disposed || this.pendingRefresh) return;
    this.pendingRefresh = true;
    this.revision++;
    this.data.dispose();
    this.data = new TreeData(this.options.treeDataProvider, this.options.manageCheckboxStateManually);
    this.selection = [];
    queueMicrotask(() => {
      this.pendingRefresh = false;
      if (!this.disposed) this.notify('refresh');
    });
  }

  async accept(event: HostTreeRequest): Promise<TreeResponse> {
    if (this.disposed || event.provider !== this.provider) return null;
    if (event.action === 'visible') {
      if (event.visible !== this.visible) {
        this.visible = event.visible;
        this.visibility.fire({ visible: this.visible });
      }
      return true;
    }
    if (event.revision !== this.revision || !this.visible) return null;
    const data = this.data;
    switch (event.action) {
      case 'children': return data.children(event.parent);
      case 'refresh': this.refresh(); return true;
      case 'select': {
        const selected = event.selection.map(key => data.entries.get(key));
        if (selected.some(item => !item) || (!this.state.multi && selected.length > 1)) return false;
        this.selection = selected.map(entry => entry!.element);
        this.selected.fire({ selection: this.selection.slice() });
        return true;
      }
      case 'expand': {
        const entry = data.entries.get(event.handle);
        if (!entry?.node.state) return false;
        (event.expanded ? this.expansion : this.collapse).fire({ element: entry.element });
        return true;
      }
      case 'check': {
        const changes = data.check(event.handle, event.checked);
        if (!changes) return false;
        if (changes.size) {
          void this.ports.send(this.owner, {
            kind: 'checks', id: this.id, provider: this.provider, revision: this.revision,
            changes: Array.from(changes, ([entry, value]) => [entry.node.handle, value]),
          }).catch(() => undefined);
          this.checked.fire({ items: Array.from(changes, ([entry, value]) => [entry.element, value ? 1 : 0]) });
        }
        return true;
      }
      case 'menu': {
        const entry = data.entries.get(event.handle);
        if (!entry || !this.ports.owns(this.owner, event.command)) return false;
        const items = this.selection.includes(entry.element) ? this.selection.slice() : [entry.element];
        await this.ports.execute(event.command, [entry.element, items]);
        return true;
      }
      case 'run': {
        const command = await data.command(event.handle);
        if (!command?.command || this.disposed || !this.visible || data !== this.data) return false;
        await this.ports.execute(command.command, command.arguments ?? []);
        return true;
      }
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.remove();
    this.data.dispose();
    this.selection = [];
    this.notify('remove');
    for (const emitter of [this.visibility, this.selected, this.expansion, this.collapse, this.checked]) emitter.dispose();
    this.watch?.dispose();
  }
}

export class HostTrees {
  private next = 1;
  private views = new Map<number, HostView>();
  constructor(private ports: Ports) {}

  api(owner: string) {
    const createTreeView = (id: string, options: TreeViewOptions) => {
      const source = options?.treeDataProvider;
      if (!id || typeof id !== 'string' || typeof source?.getChildren !== 'function' ||
          typeof source.getTreeItem !== 'function') throw new TypeError('Proveedor de árbol inválido.');
      const mine = [...this.views.values()].filter(view => view.owner === owner);
      if (mine.length >= 64 || mine.some(view => view.id === id)) throw new Error('Vista duplicada o sin espacio.');
      const key = this.next++;
      const view = new HostView(owner, id, key, options, this.ports, () => this.views.delete(key));
      this.views.set(key, view);
      try { return view.open(); }
      catch (error) { this.views.delete(key); throw error; }
    };
    return { createTreeView, registerTreeDataProvider(id: string, source: TreeDataProvider) {
      const view = createTreeView(id, { treeDataProvider: source });
      return new Disposable(view.dispose);
    } };
  }

  accept(owner: string, event: HostTreeRequest) {
    const view = this.views.get(event?.provider);
    if (!view || view.owner !== owner || view.id !== event.id) return null;
    return asExtension(owner, () => view.accept(event));
  }

  release(owner?: string) {
    for (const view of this.views.values()) {
      if (owner && view.owner !== owner) continue;
      try { view.dispose(); } catch { this.ports.warn(view.owner, 'Falló el cierre de una vista.'); }
    }
  }
}
