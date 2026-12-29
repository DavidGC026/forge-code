import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, File, Folder, Loader2 } from 'lucide-react';
import { ProductIcon } from './ProductIcon';
import type { Row, TreeRows } from '../../extensions/treeRows';

interface Props {
  model: TreeRows;
  title: string;
  id: number;
  multi?: boolean;
}

function handleKeys(e: KeyboardEvent, model: TreeRows) {
  const { rows, active } = model.snapshot();
  if (!active || e.altKey) return;
  const index = rows.indexOf(active);
  switch (e.key) {
    case 'Home': model.focus(rows[0]); break;
    case 'End': model.focus(rows[rows.length - 1]); break;
    case 'ArrowUp': if (index) model.focus(rows[index - 1]); break;
    case 'ArrowDown': if (index < rows.length - 1) model.focus(rows[index + 1]); break;
    case 'ArrowLeft':
      if (active.expanded) model.toggle(active);
      else if (active.parent) model.focus(active.parent);
      break;
    case 'ArrowRight':
      if (!active.expanded) model.toggle(active);
      else if (active.children?.length) model.focus(active.children[0]);
      break;
    case ' ':
      if (active.checked !== undefined) void model.check(active);
      else model.select(active, e.ctrlKey || e.metaKey);
      break;
    case 'Enter': void model.run(active, e.ctrlKey || e.metaKey); break;
    default: return;
  }
  e.preventDefault();
  e.stopPropagation();
}

function ItemIcon({ row }: { row: Row }) {
  if (row.busy) return <Loader2 size={14} aria-label="Cargando" className="animate-spin shrink-0" />;
  if (row.failed) return <AlertTriangle size={14} aria-label="Error al cargar" className="text-forge-gold" />;
  if (row.icon && /^[a-z0-9-]+$/.test(row.icon)) {
    return <ProductIcon name={row.icon} fallback={row.state ? 'folder' : 'file'} className="text-forge-text-dim" />;
  }
  const Icon = row.state ? Folder : File;
  return <Icon size={14} className="shrink-0 text-forge-text-dim" aria-hidden />;
}

export function TreeList({ model, title, id, multi }: Props) {
  const { busy, failed, limited, active, rows, selected, commandError } = useSyncExternalStore(model.subscribe, model.snapshot);
  const container = useRef<HTMLDivElement>(null);
  const activeId = active && 'ext-tree-' + id + '-' + active.handle;
  useEffect(() => {
    if (activeId && document.activeElement === container.current) {
      document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId]);
  const chosen = new Set(selected);
  return (
    <>
      <div role="tree" aria-label={title} tabIndex={0} ref={container} aria-activedescendant={activeId}
        aria-multiselectable={!!multi} onKeyDown={e => handleKeys(e, model)}
        className="group/tree focus:outline-none overflow-y-auto sidebar-scroll max-h-[52vh]">
        {busy && <p className="px-4 py-2 text-forge-text-dim" role="status">Cargando…</p>}
        {failed && <p className="px-4 py-2 text-forge-gold" role="alert">No se pudo cargar la vista. Pulsa Actualizar.</p>}
        {!busy && !failed && !rows.length && !limited && <p className="px-4 py-2 text-forge-text-dim">Sin elementos</p>}
        {rows.map(row => {
          const Chevron = row.expanded ? ChevronDown : ChevronRight;
          return (
            <div key={row.handle} id={'ext-tree-' + id + '-' + row.handle} role="treeitem"
              aria-label={row.accessibility || row.label} aria-expanded={row.state ? row.expanded : undefined}
              aria-selected={chosen.has(row.handle)} aria-level={row.depth}
              title={row.tooltip || [row.label, row.description].filter(Boolean).join(' · ')}
              className={'h-[26px] flex gap-1.5 items-center pr-3 cursor-pointer select-none ' +
                (chosen.has(row.handle) ? 'bg-forge-accent/15 text-forge-text-strong ' : 'hover:bg-white/5 ') +
                (active === row ? 'group-focus/tree:ring-1 group-focus/tree:ring-inset group-focus/tree:ring-forge-accent/60' : '')}
              onClick={e => { container.current?.focus({ preventScroll: true }); void model.run(row, e.ctrlKey || e.metaKey); }}>
              <span className="shrink-0" style={{ width: 2 + 13 * Math.min(row.depth - 1, 10) }} />
              {row.state ? (
                <button tabIndex={-1} aria-label={(row.expanded ? 'Contraer ' : 'Expandir ') + row.label}
                  className="shrink-0 text-forge-text-dim hover:text-forge-text-strong"
                  onClick={e => {
                    e.stopPropagation();
                    container.current?.focus({ preventScroll: true });
                    model.focus(row);
                    model.toggle(row);
                  }}><Chevron size={14} /></button>
              ) : <span className="w-3.5 shrink-0" />}
              {row.checked !== undefined && (
                <input type="checkbox" aria-label={row.label} tabIndex={-1} checked={row.checked}
                  className="shrink-0 accent-forge-accent cursor-pointer"
                  onClick={e => { e.stopPropagation(); container.current?.focus({ preventScroll: true }); }}
                  onChange={() => void model.check(row)} />
              )}
              <ItemIcon row={row} />
              <span className="truncate">{row.label}</span>
              {row.description && <span className="truncate text-[11px] text-forge-text-dim">{row.description}</span>}
            </div>
          );
        })}
      </div>
      {(limited || rows.some(row => row.limited && row.expanded)) &&
        <p className="px-3 py-2 text-forge-gold">Solo se muestra una parte del árbol.</p>}
      {commandError && <p className="px-3 py-2 text-forge-gold" role="alert">{commandError}</p>}
    </>
  );
}
