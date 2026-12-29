import {
  readBranch, readOptions, ticket, TREE_LIMITS, type HostTreeRequest, type HostTreeReveal, type TreeReveal, type TreeAction,
  type TreeBranch, type TreeChange, type TreeNode, type TreeRequest, type TreeResponse,
  type TreeSnapshot, type TreeViewInfo, type TreeOptions,
} from '../domain/trees';
import type { ViewContainer, ViewManifest } from '../domain/view-manifest';

type Ports = {
  activate(view: string): Promise<unknown>;
  changed(): void;
  send(owner: string, request: HostTreeRequest): Promise<unknown>;
};
type TreeSource = { menus?: { command: string; menu: string }[]; id: string; views?: ViewManifest[]; viewsContainers?: ViewContainer[] };
type Audience = { handles: Map<number, TreeNode>; pending: number };
type View = {
  commands: Set<string>; info: TreeViewInfo; options: TreeOptions; provider: number; revision: number;
  windows: Map<number, Audience>;
};

/** A window may address only a node it actually loaded, from a live
 * registration of a view contributed by that provider's manifest. */
export class TreeService {
  private next = 1;
  private sequence = 0;
  private views = new Map<number, View>();
  private byId = new Map<string, View>();
  constructor(private ports: Ports) {}

  begin(sources: TreeSource[], includeWebviews = false) {
    this.views.clear();
    this.byId.clear();
    for (const source of sources) {
      const commands = new Set(source.menus?.filter(item => item.menu === 'view/item/context').map(item => item.command));
      const containers = new Map(source.viewsContainers?.map(item => [item.id, item.title]));
      for (const entry of source.views ?? []) {
        if ((entry.type !== 'tree' && !includeWebviews) || this.byId.has(entry.id) || this.views.size >= 512) continue;
        const key = this.next++;
        const info = { ...entry, owner: source.id, containerName: containers.get(entry.container),
          key, ready: false, revision: 0 };
        const view = { info, commands, options: {}, provider: 0, revision: 0, windows: new Map() };
        this.views.set(key, view);
        this.byId.set(entry.id, view);
      }
    }
    this.changed();
  }

  release(owner: string) {
    const size = this.views.size;
    for (const [key, view] of this.views) if (view.info.owner === owner) {
      this.byId.delete(view.info.id);
      this.views.delete(key);
      view.windows.clear();
    }
    if (size !== this.views.size) this.changed();
  }

  private changed() { this.sequence++; this.ports.changed(); }
  snapshot(): TreeSnapshot {
    const views = [...this.views.values()].map(view => ({ ...view.info, ...view.options }));
    return { revision: this.sequence, views };
  }

  private notify(view: View, event: TreeAction) {
    return this.ports.send(view.info.owner, {
      ...event, id: view.info.id, provider: view.provider, revision: view.revision,
    });
  }
  private visible(view: View, visible: boolean) {
    if (view.provider) void this.notify(view, { action: 'visible', visible }).catch(() => undefined);
  }

  reveal(owner: string, event: HostTreeReveal): TreeReveal | null {
    const view = this.byId.get(event?.id);
    if (!view || !view.info.ready || view.info.owner !== owner || view.provider !== event.provider ||
        view.revision !== event.revision || !Array.isArray(event.path) || !event.path.length ||
        event.path.length > TREE_LIMITS.depth || !event.path.every(ticket) ||
        !Number.isInteger(event.expand) || event.expand < 0 || event.expand > 3) return null;
    return { key: view.info.key, revision: view.info.revision, path: event.path,
      expand: event.expand, select: event.select === true, focus: event.focus === true };
  }

  update(owner: string, change: TreeChange): boolean {
    const view = this.byId.get(change?.id);
    if (!view || view.info.type !== 'tree' || view.info.owner !== owner || !ticket(change.provider) || !ticket(change.revision)) return false;
    if (change.kind === 'register') {
      if (view.provider || change.revision !== 1) return false;
      view.provider = change.provider;
      view.revision = change.revision;
      view.info.ready = true;
      view.options = readOptions(change.options);
      if (view.windows.size) this.visible(view, true);
    } else {
      if (view.provider !== change.provider) return false;
      switch (change.kind) {
        case 'remove':
          view.provider = 0;
          view.info.ready = false;
          view.options = {};
          break;
        case 'checks': {
          if (change.revision !== view.revision || !Array.isArray(change.changes) ||
              change.changes.length > TREE_LIMITS.nodes) return false;
          const checks = new Map(view.info.checks);
          for (const pair of change.changes) {
            if (!Array.isArray(pair) || !ticket(pair[0]) || typeof pair[1] !== 'boolean') return false;
            checks.set(pair[0], pair[1]);
          }
          if (checks.size > TREE_LIMITS.nodes) return false;
          view.info.checks = [...checks];
          this.changed();
          return true;
        }
        case 'update':
          if (view.revision !== change.revision) return false;
          view.options = readOptions(change.options);
          this.changed();
          return true;
        case 'refresh':
          if (change.revision <= view.revision) return false;
          view.revision = change.revision;
          if (change.options) view.options = readOptions(change.options);
          break;
        default: return false;
      }
    }
    delete view.info.checks;
    view.info.revision++;
    for (const window of view.windows.values()) window.handles.clear();
    this.changed();
    return true;
  }

  private hide(view: View, sender: number) {
    if (view.windows.delete(sender) && !view.windows.size) this.visible(view, false);
  }
  close(sender: number) {
    for (const view of this.views.values()) this.hide(view, sender);
  }

  async request(sender: number, query: TreeRequest): Promise<TreeResponse> {
    const view = this.views.get(query?.key);
    if (!view || view.info.type !== 'tree') return null;
    const audience = view.windows.get(sender);
    if (query.action === 'visible') {
      if (typeof query.visible !== 'boolean') return false;
      if (!query.visible) { this.hide(view, sender); return true; }
      if (audience) return true;
      view.windows.set(sender, { handles: new Map(), pending: 0 });
      if (view.windows.size === 1) {
        this.visible(view, true);
        await this.ports.activate(view.info.id).catch(() => undefined);
      }
      return this.views.get(query.key) === view && view.info.ready;
    }
    if (!audience || !view.info.ready || query.revision !== view.info.revision || audience.pending >= 32) return null;
    const { handles } = audience;
    if (query.action === 'menu' && !view.commands.has(query.command)) return null;
    const action = validatedAction(query, handles, !!view.options.multi);
    if (!action) return null;
    const revision = view.info.revision;
    audience.pending++;
    try {
      const result = await this.notify(view, action);
      if (this.views.get(query.key) !== view || view.windows.get(sender) !== audience ||
          revision !== view.info.revision) return null;
      if (action.action !== 'children') return result === true;
      const branch = readBranch(result as TreeBranch);
      if (!branch) return null;
      if (handles.size + branch.nodes.filter(node => !handles.has(node.handle)).length > TREE_LIMITS.nodes) return null;
      for (const node of branch.nodes) handles.set(node.handle, node);
      return branch;
    } catch { return null; }
    finally { audience.pending--; }
  }
}

function validatedAction(query: TreeRequest, nodes: Map<number, TreeNode>, multi: boolean): TreeAction | null {
  switch (query.action) {
    case 'refresh': return { action: 'refresh' };
    case 'children':
      return query.parent === undefined || nodes.get(query.parent)?.state
        ? { action: 'children', parent: query.parent } : null;
    case 'select':
      return Array.isArray(query.selection) && query.selection.length <= (multi ? TREE_LIMITS.selection : 1) &&
        query.selection.every(handle => nodes.has(handle)) ? { action: 'select', selection: [...new Set(query.selection)] } : null;
    case 'expand':
      return nodes.get(query.handle)?.state && typeof query.expanded === 'boolean'
        ? { action: 'expand', handle: query.handle, expanded: query.expanded } : null;
    case 'menu':
      return nodes.has(query.handle) && typeof query.command === 'string' && query.command.length <= 256
        ? { action: 'menu', handle: query.handle, command: query.command } : null;
    case 'run':
      return nodes.get(query.handle)?.command ? { action: 'run', handle: query.handle } : null;
    case 'check':
      return nodes.get(query.handle)?.checked !== undefined && typeof query.checked === 'boolean'
        ? { action: 'check', handle: query.handle, checked: query.checked } : null;
    default: return null;
  }
}
