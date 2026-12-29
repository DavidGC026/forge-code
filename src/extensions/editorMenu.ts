// ── Editor context menu (renderer) ──────────────────────────────────────
//
// Bridges `contributes.menus` → `editor/context` onto Monaco's editor
// context menu. Monaco has no predicate-based visibility: an action is
// either registered (and shown) or it is not. So instead of registering
// everything and hiding later, this service keeps the registered set equal
// to the set of items whose `when`-clause holds right now, reconciling on
// two triggers:
//
//   • the active extension set changed (install, update, enable/disable)
//   • a context key changed (`editorLangId`, `resourceExtname`, …)
//
// Reconciliation is a diff, so a key change that affects one item does not
// re-register the rest — and an extension that leaves takes exactly its own
// actions with it (its items simply stop being derived).
//
// Erasable TypeScript, tested unbundled via Node type stripping against a
// fake host.

// Explicit .ts extensions: these modules also run unbundled under Node's
// type stripping in the test suite, where extensionless imports fail.
import type { Disposable } from './contributionRegistry.ts';
import {
  buildMenuItems, filterMenuItems, menuTree,
  groupRank,
  type MenuContributionSource,
  type ResolvedMenuItem,
} from './menus.ts';

/** The `IActionDescriptor` fields Forge fills in. Declared structurally so
 *  this module never imports monaco (tests run without it). */
export interface EditorActionDescriptor {
  id: string;
  label: string;
  contextMenuGroupId: string;
  contextMenuOrder: number;
  run(): void;
}

/** The slice of `monaco.editor` the service needs. */
export interface EditorActionHost {
  addEditorAction(descriptor: EditorActionDescriptor): Disposable;
}

export interface EditorMenuServiceOptions {
  /** Evaluates an item's when-clause (null/empty always matches). */
  matchWhen(expression: string | null): boolean;
  /** Runs the command; the active resource travels as the argument, the
   *  VS Code contract for editor-menu commands. */
  execute(command: string, ...args: unknown[]): boolean;
  /** Path of the file in the active editor, or null when there is none. */
  activeResource?: () => string | null;
  submenu?: (owner: string, id: string, resource: string | null) => void;
  warn?: (message: string) => void;
}

interface RegisteredAction {
  /** Re-registers when the label or placement changes (extension update). */
  fingerprint: string;
  disposable: Disposable;
}

/** Action id namespace, keyed by owner so two extensions contributing the
 *  same command id stay distinct registrations in Monaco. */
export function editorActionId(item: ResolvedMenuItem): string {
  if (item.branch) return 'forge.submenu.' + encodeURIComponent(item.ownerId) + '/' + encodeURIComponent(item.branch.id);
  return `forge.extension.${item.ownerId}.${item.command}`;
}

/** Maps a resolved menu item onto Monaco's action descriptor, translating
 *  the VS Code `group@order` syntax into Monaco's two separate fields. */
export function toEditorActionDescriptor(
  item: ResolvedMenuItem,
  run: () => void,
): EditorActionDescriptor {
  const { name, order } = groupRank(item.group);
  return {
    id: editorActionId(item),
    label: item.branch ? item.title + ' …' : item.title,
    contextMenuGroupId: name,
    contextMenuOrder: order,
    run,
  };
}

function fingerprintOf(item: ResolvedMenuItem): string {
  const { name, order } = groupRank(item.group);
  return `${item.title}\0${name}\0${order}`;
}

export class EditorMenuService {
  private readonly registered = new Map<string, RegisteredAction>();
  private readonly options: EditorMenuServiceOptions;
  private host: EditorActionHost | null = null;
  private extensions: MenuContributionSource[] = [];
  private readonly warn: (message: string) => void;

  constructor(options: EditorMenuServiceOptions) {
    this.options = options;
    this.warn = options.warn ?? ((message) => console.warn('[forge:ext]', message));
  }

  /** Attaches the live monaco.editor namespace. A different host means the
   *  previous registrations are meaningless, so the set is rebuilt. */
  attach(host: EditorActionHost): void {
    if (this.host === host) return;
    this.disposeAll();
    this.host = host;
    this.refresh();
  }

  /** Declares the active extension set (already filtered to enabled ones by
   *  the caller; disabled entries are dropped here too). */
  sync(extensions: MenuContributionSource[]): void {
    this.extensions = extensions;
    this.refresh();
  }

  /** Re-evaluates visibility and reconciles the registered actions. Cheap
   *  to call on every context-key change: unchanged items are not touched. */
  refresh(): void {
    if (!this.host) return;
    const items = menuTree(filterMenuItems(buildMenuItems(this.extensions, 'editor/context'), expr => this.options.matchWhen(expr)));
    const wanted = new Map<string, ResolvedMenuItem>();
    for (const item of items) {
      if (item.branch && !this.options.submenu) continue;
      // A single extension declaring the same command twice in the menu
      // would collide on the action id: the first declaration wins.
      const id = editorActionId(item);
      if (!wanted.has(id)) wanted.set(id, item);
    }

    for (const [id, entry] of [...this.registered]) {
      const next = wanted.get(id);
      if (next && fingerprintOf(next) === entry.fingerprint) {
        wanted.delete(id); // already registered as-is
        continue;
      }
      this.retire(id, entry);
    }

    for (const [id, item] of wanted) {
      const descriptor = toEditorActionDescriptor(item, () => {
        const resource = this.options.activeResource?.() ?? null;
        if (item.branch) this.options.submenu?.(item.ownerId, item.branch.id, resource);
        else this.options.execute(item.command, resource ?? undefined);
      });
      try {
        this.registered.set(id, {
          fingerprint: fingerprintOf(item),
          disposable: this.host.addEditorAction(descriptor),
        });
      } catch (err) {
        this.warn(`registering editor action "${id}" failed: ${(err as Error).message}`);
      }
    }
  }

  /** Registered action ids, in registration order — for tests and debug. */
  registeredIds(): string[] {
    return [...this.registered.keys()];
  }

  private disposeAll(): void {
    for (const [id, entry] of [...this.registered]) this.retire(id, entry);
  }

  private retire(id: string, entry: RegisteredAction): void {
    try {
      entry.disposable.dispose();
    } catch (err) {
      this.warn(`retiring editor action "${id}" failed: ${(err as Error).message}`);
    }
    this.registered.delete(id);
  }
}
