import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import { contextKeys } from '../../extensions/contextKeys';
import { buildMenuItems, filterMenuItems, groupRank, type ResolvedMenuItem } from '../../extensions/menus';
import { extensionCommandService } from '../../extensions/registry';
import { useStore } from '../../store';
import { ProductIcon } from './ProductIcon';

type Item = ResolvedMenuItem;
type Anchor = { x: number; y: number };
type Options = {
  items: Item[]; anchor: Anchor; label: string;
  close(): void; run(item: Item): void;
};

export function useMenuEntries(menu: string) {
  const installed = useStore(state => state.installedExtensions);
  const disabled = useStore(state => state.safeMode.active);
  useSyncExternalStore(contextKeys.subscribe, contextKeys.version);
  return useMemo(() => disabled ? [] : buildMenuItems(
    installed.filter(ext => ext.trust?.activation !== 'blocked'), menu,
  ), [disabled, installed, menu]);
}
export function matchingMenu(items: Item[], keys: Record<string, unknown>) {
  return filterMenuItems(items, expr => contextKeys.match(expr, keys));
}

export function ActionsMenu({ items, anchor, label, run, close }: Options) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const { width, height } = node.getBoundingClientRect();
    node.style.left = Math.max(4, Math.min(anchor.x, innerWidth - width - 6)) + 'px';
    node.style.top = Math.max(4, Math.min(anchor.y, innerHeight - height - 6)) + 'px';
    node.querySelector('button')?.focus({ preventScroll: true });
  }, [anchor, items.length]);
  useEffect(() => {
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) dismiss.current();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('scroll', outside, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('scroll', outside, true);
    };
  }, []);
  if (!items.length) return null;
  return createPortal(
    <div ref={ref} role="menu" aria-label={label}
      className="context-menu fixed max-h-[70vh] overflow-y-auto sidebar-scroll max-w-[min(360px,95vw)]"
      onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}
      onKeyDown={e => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') { close(); return; }
        const buttons = Array.from(e.currentTarget.querySelectorAll('button'));
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const index = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
          : (current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[index]?.focus();
      }}>
      {items.map((item, i) => (
        <div key={i}>
          {i > 0 && groupRank(item.group).name !== groupRank(items[i - 1].group).name &&
            <div role="separator" className="context-menu-divider" />}
          <button role="menuitem" title={item.title + ' · ' + item.ownerId}
            className="context-menu-item flex gap-2 items-center w-full text-left focus:bg-forge-accent/15 focus:outline-none"
            onClick={() => { close(); run(item); }}>
            {item.icon && <ProductIcon name={item.icon} />}
            <span className="truncate">{item.title}</span>
          </button>
        </div>
      ))}
    </div>, document.body,
  );
}

export function ToolbarActions({ label, items, resource, onRun }: {
  label: string; items: Item[]; resource?: string; onRun?: (item: Item) => void;
}) {
  const [anchor, setAnchor] = useState<Anchor>();
  const trigger = useRef<HTMLButtonElement>(null);
  const direct = items.filter(item => item.icon && groupRank(item.group).name === 'navigation').slice(0, 2);
  const more = items.filter(item => !direct.includes(item));
  const run = (item: Item) => {
    if (onRun) return onRun(item);
    if (resource) extensionCommandService.execute(item.command, { $forgeResource: resource });
    else extensionCommandService.execute(item.command);
  };
  useEffect(() => { if (!more.length) setAnchor(undefined); }, [more.length]);
  if (!items.length) return null;
  return <>
    {direct.map((item, i) =>
      <button key={i} className="forge-toolbar-button shrink-0" title={item.title} aria-label={item.title}
        onClick={() => run(item)}><ProductIcon name={item.icon!} /></button>)}
    {!!more.length &&
      <button ref={trigger} className="forge-toolbar-button shrink-0" title={label} aria-label={label}
        aria-haspopup="menu" aria-expanded={!!anchor}
        onClick={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          setAnchor(anchor ? undefined : { x: rect.left, y: rect.bottom + 3 });
        }}>
        <MoreHorizontal size={14} />
      </button>}
    {anchor && <ActionsMenu items={more} anchor={anchor} label={label} run={run}
      close={() => { setAnchor(undefined); trigger.current?.focus({ preventScroll: true }); }} />}
  </>;
}

export function EditorActions({ resource }: { resource: string }) {
  const items = useMenuEntries('editor/title');
  return <ToolbarActions label="Acciones de extensiones" items={matchingMenu(items, {})} resource={resource} />;
}
