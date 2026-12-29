import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import { groupRank, menuTree, type ResolvedMenuItem } from '../../extensions/menus';
import { ProductIcon } from './ProductIcon';

type Item = ResolvedMenuItem;

function identity(item: Item) {
  return JSON.stringify([item.ownerId, item.branch?.id ?? null, item.command]);
}

/** One pane keeps deep menus usable on a narrow monitor. Each step resolves
 * against the latest visible entries, even if context or inventory changed. */
export default function MenuOptions({ items, run, close, children, nested = false }: {
  items: Item[]; run(item: Item): void; close(): void; children?: ReactNode; nested?: boolean;
}) {
  const [path, setPath] = useState<string[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const restore = useRef<string>();
  let options = nested ? items : menuTree(items);
  let parent: Item | undefined;
  let depth = 0;
  for (const step of path) {
    const next = options.find(item => item.branch && identity(item) === step);
    if (!next?.branch) break;
    parent = next;
    depth++;
    options = next.branch.items;
  }

  useLayoutEffect(() => {
    if (depth < path.length) { setPath(path.slice(0, depth)); return; }
    if (!depth && children && !restore.current) return;
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button[data-entry]') ?? []);
    const target = buttons.find(button => button.dataset.entry === restore.current) ?? buttons[0];
    restore.current = undefined;
    target?.focus({ preventScroll: true });
    if (ref.current?.parentElement) ref.current.parentElement.scrollTop = 0;
  }, [path, depth]);

  const back = () => {
    if (!parent) { close(); return; }
    restore.current = path[path.length - 1];
    setPath(path.slice(0, -1));
  };
  const activate = (item: Item) => {
    if (item.branch) { setPath([...path, identity(item)]); return; }
    close();
    run(item);
  };
  const style = 'context-menu-item flex gap-2 items-center w-full text-left focus:bg-forge-accent/15 focus:outline-none';
  return <div ref={ref} onKeyDown={e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLButtonElement) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) e.target.click();
      return;
    }
    if (!['ArrowRight', 'ArrowLeft', 'Escape', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const active = document.activeElement as HTMLButtonElement;
    if (e.key === 'ArrowRight' && active?.getAttribute('aria-haspopup') !== 'menu') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'ArrowLeft') { back(); return; }
    if (e.key === 'ArrowRight') { active.click(); return; }
    const buttons = Array.from(e.currentTarget.querySelectorAll('button:not(:disabled)'));
    const index = buttons.indexOf(active);
    const target = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
      : (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    (buttons[target] as HTMLButtonElement)?.focus();
  }}>
    {!parent && children}
    {parent && <>
      <button role="menuitem" aria-label={'Volver de ' + parent.title}
        className={style + ' text-forge-text-dim'} onClick={back}>
        <ChevronLeft size={14} className="shrink-0"/><span className="truncate">{parent.title}</span>
      </button>
      <div role="separator" className="context-menu-divider" />
    </>}
    {options.map((item, index) => (
      <div key={identity(item) + index}>
        {index > 0 && groupRank(item.group).name !== groupRank(options[index - 1].group).name &&
          <div role="separator" className="context-menu-divider" />}
        <button role="menuitem" aria-label={item.title} title={item.title + ' · ' + item.ownerId} data-entry={identity(item)}
          aria-haspopup={item.branch ? 'menu' : undefined} className={style} onClick={() => activate(item)}>
          {item.icon && <ProductIcon name={item.icon}/>}
          <span className="truncate">{item.title}</span>
          {item.branch && <ChevronRight size={14} className="ml-auto shrink-0"/>}
        </button>
      </div>
    ))}
  </div>;
}
