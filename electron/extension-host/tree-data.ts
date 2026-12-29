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

  constructor(private provider: TreeDataProvider) {}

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
        bytes += Buffer.byteLength(JSON.stringify(entry.node));
        if (bytes > 768 * 1024) break;
        staged.push(entry);
      }
      if (bytes > 768 * 1024) break;
    }
    for (const entry of staged) {
      if (this.entries.size >= TREE_LIMITS.nodes) break;
      this.entries.set(entry.node.handle, entry);
      nodes.push(entry.node);
    }
    return { nodes, limited: result.length !== nodes.length };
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
