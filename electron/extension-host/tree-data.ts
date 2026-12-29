import { utf8Size } from './bytes';
import { TREE_LIMITS, type TreeBranch, type TreeNode } from '../extensions/domain/trees';
import { nodeFor, type TreeDataProvider, type TreeItem } from './vscode-api/tree-item';
import { CancellationTokenSource } from './vscode-api/primitives';

type Entry = {
  element: unknown; item: TreeItem; node: TreeNode; parent?: Entry; depth: number;
  resolved?: Promise<TreeItem | undefined>;
};

/** One instance per revision. Parent requests are shared, so multiple
 * windows never issue duplicate handles or subscribe to different items. */
export class TreeData {
  private next = 1;
  private readonly pending = new Map<number, Promise<TreeBranch | null>>();
  readonly entries = new Map<number, Entry>();
  private readonly token = new CancellationTokenSource();

  constructor(private provider: TreeDataProvider, private manual = false) {}

  dispose() {
    this.token.cancel();
    this.token.dispose();
    this.pending.clear();
    this.entries.clear();
  }

  children(handle?: number): Promise<TreeBranch | null> {
    const key = handle ?? 0;
    const parent = handle === undefined ? undefined : this.entries.get(handle);
    if (handle !== undefined && (!parent || !parent.node.state)) return Promise.resolve(null);
    const cached = this.pending.get(key);
    if (cached) return cached;
    const result = this.load(parent).catch(error => {
      this.pending.delete(key);
      throw error;
    });
    this.pending.set(key, result);
    return result;
  }

  private async load(parent?: Entry): Promise<TreeBranch | null> {
    const depth = (parent?.depth ?? 0) + 1;
    const nodes: TreeNode[] = [];
    if (depth > TREE_LIMITS.depth || this.entries.size >= TREE_LIMITS.nodes) return { nodes, limited: true };
    const result = await this.provider.getChildren(parent?.element);
    if (this.token.token.isCancellationRequested) return null;
    if (!Array.isArray(result)) return { nodes, limited: false };
    const max = Math.min(result.length, TREE_LIMITS.children, TREE_LIMITS.nodes - this.entries.size);
    const ancestors = new Set<unknown>();
    for (let entry = parent; entry; entry = entry.parent) ancestors.add(entry.element);
    const staged: Entry[] = [];
    let bytes = 0;
    // Avoid scheduling hundreds of filesystem calls at once. Commit a
    // branch only after the provider succeeds and its revision is current.
    for (let i = 0; i < max; i += 12) {
      const items = await Promise.all(result.slice(i, Math.min(max, i + 12)).map(async element => {
        if (element == null || ancestors.has(element)) return;
        const item = await this.provider.getTreeItem(element);
        const node = nodeFor(this.next++, item, !!this.provider.resolveTreeItem);
        if (node) return { node, item, element, depth, parent };
      }));
      if (this.token.token.isCancellationRequested) return null;
      for (const entry of items) {
        if (!entry) continue;
        bytes += utf8Size(JSON.stringify(entry.node));
        if (bytes > 768 * 1024) break;
        staged.push(entry);
      }
      if (bytes > 768 * 1024) break;
    }
    for (const entry of staged) {
      if (this.entries.size >= TREE_LIMITS.nodes) break;
      if (!this.manual && parent?.node.checked && entry.node.checked === false) entry.node.checked = true;
      this.entries.set(entry.node.handle, entry);
      nodes.push(entry.node);
    }
    return { nodes, limited: result.length !== nodes.length };
  }

  /** Walk the parent chain, then load just the corresponding branches.
   * Stable ids permit providers that reconstruct their elements per call. */
  async pathFor(element: unknown): Promise<number[] | undefined> {
    if (!this.provider.getParent || element == null) return;
    const ancestors = new Set<unknown>();
    for (let item: unknown = element; item != null; item = await this.provider.getParent(item)) {
      if (this.token.token.isCancellationRequested || ancestors.size >= TREE_LIMITS.depth || ancestors.has(item)) return;
      ancestors.add(item);
    }
    const path: number[] = [];
    let parent: number | undefined;
    for (const item of [...ancestors].reverse()) {
      const branch = await this.children(parent);
      if (!branch) return;
      let node = branch.nodes.find(n => this.entries.get(n.handle)?.element === item);
      if (!node) {
        const id = (await this.provider.getTreeItem(item))?.id;
        if (!id) return;
        const same = branch.nodes.filter(n => n.id === id);
        if (same.length !== 1) return;
        node = same[0];
      }
      if (this.token.token.isCancellationRequested) return;
      path.push(node.handle);
      parent = node.handle;
    }
    return path;
  }

  check(handle: number, checked: boolean) {
    const target = this.entries.get(handle);
    if (target?.node.checked === undefined) return;
    const changes = new Map<Entry, boolean>();
    const set = (entry: Entry, value: boolean) => {
      if (entry.node.checked === undefined || entry.node.checked === value) return;
      entry.node.checked = value;
      changes.set(entry, value);
    };
    set(target, checked);
    if (!this.manual) {
      const children = new Map<Entry, Entry[]>();
      for (const entry of this.entries.values()) if (entry.parent) {
        const group = children.get(entry.parent) ?? [];
        group.push(entry);
        children.set(entry.parent, group);
      }
      const visit = (entry: Entry) => {
        for (const child of children.get(entry) ?? []) {
          set(child, checked);
          visit(child);
        }
      };
      visit(target);
      for (let parent = target.parent; parent; parent = parent.parent) {
        const siblings = children.get(parent)?.filter(child => child.node.checked !== undefined);
        if (siblings?.length) set(parent, siblings.every(child => child.node.checked));
      }
    }
    return changes;
  }

  async command(handle: number) {
    const entry = this.entries.get(handle);
    if (!entry) return;
    if (!entry.item.command && this.provider.resolveTreeItem) {
      entry.resolved ??= Promise.resolve(this.provider.resolveTreeItem(entry.item, entry.element, this.token.token))
        .then(item => item ?? entry.item);
      const item = await entry.resolved;
      if (!this.token.token.isCancellationRequested) return item?.command;
    } else {
      return entry.item.command;
    }
  }
}
