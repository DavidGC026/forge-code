import { shortText, type TreeNode } from '../../extensions/domain/trees';
import { Uri, type CancellationToken, type Event } from './primitives';
import { ThemeIcon } from './status-bar';
import type { MarkdownString } from './language-types';

export const TreeItemCollapsibleState = Object.freeze({ None: 0, Collapsed: 1, Expanded: 2 });
export const TreeItemCheckboxState = Object.freeze({ Unchecked: 0, Checked: 1 });
type Label = string | { label: string; highlights?: [number, number][] };
export class TreeItem {
  id?: string;
  label?: Label;
  description?: string | boolean;
  tooltip?: string | MarkdownString;
  contextValue?: string;
  resourceUri?: Uri;
  command?: { command: string; title: string; arguments?: unknown[] };
  iconPath?: unknown;
  accessibilityInformation?: { label: string };
  checkboxState?: number | { state: number };
  constructor(labelOrUri: Label | Uri, public collapsibleState = 0) {
    if (labelOrUri instanceof Uri) this.resourceUri = labelOrUri;
    else this.label = labelOrUri;
  }
}

type Result<T> = T | null | undefined | PromiseLike<T | null | undefined>;
export interface TreeDataProvider {
  getTreeItem(element: unknown): TreeItem | PromiseLike<TreeItem>;
  getChildren(element?: unknown): Result<unknown[]>;
  getParent?(element: unknown): Result<unknown>;
  resolveTreeItem?(item: TreeItem, element: unknown, token: CancellationToken): Result<TreeItem>;
  onDidChangeTreeData?: Event<unknown>;
}
export type TreeViewOptions = {
  treeDataProvider: TreeDataProvider; canSelectMany?: boolean;
  showCollapseAll?: boolean; manageCheckboxStateManually?: boolean;
};

/** Serialize only presentation fields. The original element and its
 * command arguments stay in the host, including circular data. */
export function nodeFor(handle: number, item: TreeItem, deferred: boolean): TreeNode | undefined {
  const resource = item?.resourceUri?.path;
  const label = shortText(typeof item?.label === 'string' ? item.label : item?.label?.label)
    || shortText(resource?.split('/').pop());
  if (!label) return;
  const checkbox = typeof item.checkboxState === 'object' ? item.checkboxState?.state : item.checkboxState;
  const description = item.description === true ? resource?.slice(0, resource.lastIndexOf('/')) : item.description;
  return {
    handle, label, description: shortText(description), id: shortText(item.id, 256),
    accessibility: shortText(item.accessibilityInformation?.label),
    tooltip: shortText(typeof item.tooltip === 'string' ? item.tooltip : item.tooltip?.value, 1024),
    icon: item.iconPath instanceof ThemeIcon ? shortText(item.iconPath.id, 96) : undefined,
    state: item.collapsibleState === 1 || item.collapsibleState === 2 ? item.collapsibleState : 0,
    context: shortText(item.contextValue, 256), command: deferred || !!item.command?.command,
    checked: checkbox === 0 || checkbox === 1 ? checkbox === 1 : undefined,
  };
}
