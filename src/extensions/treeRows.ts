import type { TreeAction, TreeNode, TreeResponse, TreeViewInfo } from '../../electron/extensions/domain/trees';

export type Row = TreeNode & {
  parent?: Row; path: string; depth: number; expanded: boolean; children?: Row[];
  busy?: boolean; failed?: boolean; limited?: boolean;
};
type State = {
  rows: Row[]; selected: number[]; busy: boolean; failed: boolean;
  limited: boolean; active?: Row; commandError?: string;
};

type Request = (view: TreeViewInfo, action: TreeAction) => Promise<TreeResponse>;

/** Keep the UI responsive when a provider marks a whole hierarchy as
 * expanded. Only visible branches enter the queue. A refresh owns a new
 * model, so delayed results never replace rows in a newer revision. */
export class TreeRows {
  private root: Row[] = [];
  private queue: (Row | undefined)[] = [];
  private running = 0;
  private disposed = false;
  private restore?: string;
  private listeners = new Set<() => void>();
  private state: State = { rows: [], selected: [], busy: false, limited: false, failed: false };
  private view: TreeViewInfo;
  private request: Request;
  private choices: Map<string, boolean>;

  constructor(view: TreeViewInfo, request: Request, choices: Map<string, boolean>) {
    this.view = view;
    this.request = request;
    this.choices = choices;
  }

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(change: Partial<State> = {}) {
    if (this.disposed) return;
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  private flatten() {
    const rows: Row[] = [];
    const visit = (items: Row[]) => {
      for (const row of items) {
        rows.push(row);
        if (row.expanded && row.children) visit(row.children);
        else if (row.expanded && !row.failed && !row.busy) {
          row.busy = true;
          this.queue.push(row);
        }
      }
    };
    visit(this.root);
    let active = this.state.active;
    if (this.restore) {
      const found = rows.find(row => row.path === this.restore);
      if (found) { active = found; this.restore = undefined; }
    }
    while (active && !rows.includes(active)) active = active.parent;
    this.publish({ rows, active: active ?? rows[0] });
  }

  start(restore?: string) {
    this.restore = restore;
    this.publish({ busy: true });
    this.queue.push(undefined);
    this.loadMore();
  }

  dispose() {
    this.disposed = true;
    this.queue = [];
    this.listeners.clear();
  }

  private loadMore() {
    while (!this.disposed && this.running < 8 && this.queue.length) {
      const parent = this.queue.shift();
      if (parent && (!parent.expanded || !this.state.rows.includes(parent))) {
        parent.busy = false;
        continue;
      }
      this.running++;
      void this.load(parent).finally(() => { this.running--; this.loadMore(); });
    }
  }

  private async load(parent?: Row) {
    const branch = await this.request(this.view, { action: 'children', parent: parent?.handle });
    if (this.disposed) return;
    const ok = branch && typeof branch === 'object' ? branch : undefined;
    const counts = new Map<string, number>();
    const children = (ok?.nodes ?? []).map(node => {
      const count = counts.get(node.label) ?? 0;
      counts.set(node.label, count + 1);
      const path = node.id ? 'id:' + node.id : (parent?.path ?? '') + '/' + JSON.stringify([node.label, count]);
      const expanded = !!node.state && (this.choices.get(path) ?? node.state === 2);
      const row: Row = { ...node, depth: (parent?.depth ?? 0) + 1, parent, path, expanded, busy: expanded };
      if (expanded) this.queue.push(row);
      return row;
    });
    const result = { failed: !ok, busy: false, limited: !!ok?.limited };
    if (parent) Object.assign(parent, result, { children: ok ? children : undefined });
    else { this.root = children; this.state = { ...this.state, ...result }; }
    this.flatten();
  }

  focus(row: Row) {
    this.restore = undefined;
    this.publish({ active: row });
  }

  select(row: Row, more = false) {
    const current = this.state.selected;
    const selection = more && this.view.multi
      ? current.includes(row.handle) ? current.filter(key => key !== row.handle) : [...current.slice(-255), row.handle]
      : [row.handle];
    this.restore = undefined;
    this.publish({ active: row, selected: selection, commandError: undefined });
    void this.request(this.view, { action: 'select', selection });
  }

  toggle(row: Row, expanded = !row.expanded) {
    if (!row.state || expanded === row.expanded) return;
    this.choices.set(row.path, expanded);
    if (this.choices.size > 4096) this.choices.delete(this.choices.keys().next().value!);
    row.expanded = expanded;
    void this.request(this.view, { action: 'expand', handle: row.handle, expanded });
    if (expanded) row.failed = false;
    this.flatten();
    this.loadMore();
  }

  collapseAll() {
    for (const row of this.state.rows) {
      if (!row.expanded) continue;
      row.expanded = false;
      this.choices.set(row.path, false);
      void this.request(this.view, { action: 'expand', handle: row.handle, expanded: false });
    }
    this.flatten();
  }

  async check(row: Row) {
    if (row.checked === undefined) return;
    this.focus(row);
    const checked = !row.checked;
    if (await this.request(this.view, { action: 'check', handle: row.handle, checked })) {
      row.checked = checked;
      this.publish();
    }
  }

  async menu(row: Row, command: string) {
    if (!this.state.selected.includes(row.handle)) this.select(row);
    const ok = await this.request(this.view, { action: 'menu', handle: row.handle, command });
    if (!ok) this.publish({ commandError: 'No se pudo ejecutar el comando de la fila.' });
  }

  async run(row: Row, more = false) {
    this.select(row, more);
    if (more && this.view.multi) return;
    if (row.state) this.toggle(row);
    if (row.command) {
      const result = await this.request(this.view, { action: 'run', handle: row.handle });
      if (result === null) this.publish({ commandError: 'La extensión no pudo ejecutar la acción.' });
    }
  }
}
