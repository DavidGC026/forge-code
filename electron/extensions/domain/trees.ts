import type { ViewManifest } from './view-manifest';

export const TREE_LIMITS = { children: 500, nodes: 4096, depth: 24, selection: 256 };
export type TreeBadge = { value: number; tooltip: string };
export type TreeOptions = {
  title?: string; description?: string; message?: string; badge?: TreeBadge;
  multi?: boolean; collapseAll?: boolean;
};
export type TreeViewInfo = ViewManifest & TreeOptions & {
  checks?: [number, boolean][];
  key: number; owner: string; containerName?: string; ready: boolean; revision: number;
};
export type TreeSnapshot = { revision: number; views: TreeViewInfo[] };
export type TreeNode = {
  handle: number; label: string; id?: string; icon?: string; description?: string; tooltip?: string;
  state: 0 | 1 | 2; command: boolean; context?: string; accessibility?: string; checked?: boolean;
};
export type TreeBranch = { nodes: TreeNode[]; limited: boolean };
type Ref = { id: string; provider: number; revision: number };
export type RevealOptions = { select: boolean; focus: boolean; expand: number };
export type HostTreeReveal = Ref & RevealOptions & { path: number[] };
export type TreeReveal = RevealOptions & { path: number[]; key: number; revision: number };
export type RevealRequest = { id: number; tree: TreeReveal };
export type TreeChange = Ref & (
  | { kind: 'checks'; changes: [number, boolean][] }
  | { kind: 'register' | 'update'; options: TreeOptions }
  | { kind: 'refresh' | 'remove'; options?: TreeOptions }
);
export type TreeAction =
  | { action: 'visible'; visible: boolean }
  | { action: 'children'; parent?: number }
  | { action: 'expand'; handle: number; expanded: boolean }
  | { action: 'select'; selection: number[] }
  | { action: 'check'; handle: number; checked: boolean }
  | { action: 'menu'; handle: number; command: string }
  | { action: 'run'; handle: number }
  | { action: 'refresh' };
export type HostTreeRequest = Ref & TreeAction;
export type TreeRequest = { key: number; revision: number } & TreeAction;
export type TreeResponse = TreeBranch | boolean | null;
export type TreesApi = {
  snapshot(): Promise<TreeSnapshot>;
  onChange(listener: (snapshot: TreeSnapshot) => void): { dispose(): void };
  onReveal(listener: (request: RevealRequest) => void): { dispose(): void };
  respond(id: number, ok: boolean): void;
  request(query: TreeRequest): Promise<TreeResponse>;
};

export const ticket = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;
export const shortText = (s: unknown, limit = 512) => typeof s === 'string' ? s.slice(0, limit) : undefined;
export function readOptions(raw: TreeOptions): TreeOptions {
  const badge = raw?.badge;
  return {
    title: shortText(raw?.title, 192), description: shortText(raw?.description),
    message: shortText(raw?.message, 4096),
    badge: badge && Number.isSafeInteger(badge.value) && badge.value >= 0
      ? { value: badge.value, tooltip: shortText(badge.tooltip) ?? '' } : undefined,
    multi: raw?.multi === true, collapseAll: raw?.collapseAll === true,
  };
}

export function readBranch(raw: TreeBranch): TreeBranch | null {
  if (!Array.isArray(raw?.nodes) || raw.nodes.length > TREE_LIMITS.children) return null;
  const seen = new Set<number>();
  const nodes: TreeNode[] = [];
  for (const item of raw.nodes) {
    if (!ticket(item?.handle) || seen.has(item.handle) || ![0, 1, 2].includes(item.state) ||
        typeof item.label !== 'string' || !item.label) return null;
    seen.add(item.handle);
    nodes.push({
      handle: item.handle, label: item.label.slice(0, 512), state: item.state,
      command: item.command === true, icon: shortText(item.icon, 96), id: shortText(item.id, 256),
      description: shortText(item.description), tooltip: shortText(item.tooltip, 1024),
      accessibility: shortText(item.accessibility), context: shortText(item.context, 256),
      checked: typeof item.checked === 'boolean' ? item.checked : undefined,
    });
  }
  return { nodes, limited: raw.limited === true };
}
