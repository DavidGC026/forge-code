import { useEffect, useMemo, useRef, useState } from 'react';
import { LockKeyhole, NotebookText, Blocks, Columns2, GitBranch, Pin, Rows2, Square, X } from 'lucide-react';
import { useStore } from '../../store';
import { singleView, type EditorGroup } from '../../store/utils/editorGroups';
import { displayPath } from '../../store/utils/editorPaths';
import { ResourceIcon } from '../Extensions/ResourceIcon';
import { relativizePath } from './EditorChrome';
import type { Tab } from '../../types';

function TabContextMenu({
  x,
  y,
  tab,
  index,
  onClose,
}: {
  x: number;
  y: number;
  tab: Tab;
  index: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    ref.current?.querySelector('button')?.focus();
    document.addEventListener('mousedown', handleDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [onClose]);

  const item = (label: string, action: () => void) => (
    <button className="context-menu-item w-full text-left" onClick={() => { action(); onClose(); }}>
      {label}
    </button>
  );

  const { closeView, closeGroupTabs, editorGroups, showInGroup, splitEditor, togglePinTab, workspacePath } =
    useStore.getState();
  const split = editorGroups.length > 1;
  // A live view cannot be drawn twice: it moves, and never leaves nothing behind.
  const movable = split || !singleView(tab) || editorGroups[index].tabs.length > 1;
  const isRealFile = !tab.virtual && !tab.mounted && !tab.gitDiff && !tab.extension && !tab.webview;

  return (
    <div
      ref={ref}
      className="context-menu fixed z-50"
      aria-label="Acciones de pestaña"
      style={{ top: Math.max(4, Math.min(y, window.innerHeight - 390)), left: Math.max(4, Math.min(x, window.innerWidth - 240)) }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const buttons = Array.from(e.currentTarget.querySelectorAll('button'));
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {item(tab.pinned ? 'Desanclar pestaña' : 'Anclar pestaña', () => togglePinTab(tab.id))}
      <div className="context-menu-divider" />
      {movable && !split && item('Dividir a la derecha', () => splitEditor('row', tab.id))}
      {movable && !split && item('Dividir hacia abajo', () => splitEditor('column', tab.id))}
      {split && !singleView(tab) && !editorGroups[1 - index].tabs.includes(tab.id) &&
        item('Ver también en el otro editor', () => showInGroup(tab.id, 1 - index))}
      {split && item('Mover al otro editor', () => showInGroup(tab.id, 1 - index, { move: true }))}
      {movable && <div className="context-menu-divider" />}
      {item('Cerrar', () => void closeView(tab.id, index))}
      {item('Cerrar otras', () => void closeGroupTabs(index, { except: tab.id }))}
      {item('Cerrar guardadas', () => void closeGroupTabs(index, { savedOnly: true }))}
      {item('Cerrar todas', () => void closeGroupTabs(index))}
      {tab.mounted && item('Copiar URI', () => void navigator.clipboard.writeText(tab.mounted!.disconnected ?? tab.path))}
      {isRealFile && (
        <>
          <div className="context-menu-divider" />
          {item('Copiar ruta', () => void navigator.clipboard.writeText(tab.path))}
          {item('Copiar ruta relativa', () =>
            void navigator.clipboard.writeText(relativizePath(workspacePath, tab.path)),
          )}
          {item('Mostrar en administrador de archivos', () =>
            void window.electronAPI.revealInFolder(tab.path),
          )}
        </>
      )}
    </div>
  );
}

/** The tab being dragged, shared by the bars of both groups. */
let dragged: { id: string; group: number } | null = null;

/** Tabs of one group. They keep drag, pin and close actions. */
export function TabBar({ group, index, focused }: { group: EditorGroup; index: number; focused: boolean }) {
  // The lock covers the whole editor area, so it is shown once.
  const lock = useStore(s => index === 0 ? s.groupLock : null);
  const allTabs = useStore((s) => s.openTabs);
  const openTabs = useMemo(() => allTabs.filter((tab) => group.tabs.includes(tab.id)), [allTabs, group.tabs]);
  const activeTabId = group.active;
  const split = useStore((s) => s.editorGroups.length > 1);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const closeView = useStore((s) => s.closeView);
  const togglePinTab = useStore((s) => s.togglePinTab);
  const moveTab = useStore((s) => s.moveTab);
  const showInGroup = useStore((s) => s.showInGroup);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; tab: Tab } | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  /** Dropping on a tab places it there; anywhere else, at the end. */
  const drop = (event: React.DragEvent, target?: string) => {
    if (!dragged) return;
    event.preventDefault();
    event.stopPropagation();
    const { id, group: from } = dragged;
    if (from !== index) showInGroup(id, index, { move: true });
    if (target) moveTab(id, target);
    dragged = null;
    setDragOverId(null);
  };

  const hasActiveTab = openTabs.some((tab) => tab.id === activeTabId);
  if (openTabs.length === 0) return null;

  return (
    <div className="h-[36px] shrink-0 flex items-stretch bg-forge-tabbar border-b border-forge-border/70 select-none"
      onDragOver={(e) => { if (dragged && dragged.group !== index) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
      onDrop={(e) => drop(e)}>
    <div role="tablist" aria-label={split ? `Archivos abiertos en el editor ${index + 1}` : 'Archivos abiertos'}
      className="min-w-0 flex-1 flex items-end gap-1 px-1.5 overflow-x-auto sidebar-scroll">
      {lock && <button className="sticky left-0 z-10 shrink-0 h-full px-2 text-forge-gold bg-forge-tabbar hover:text-forge-text"
        aria-label="Desbloquear grupo de editores" title={'Bloqueado por ' + lock + '. Desbloquear grupo de editores'}
        onClick={() => useStore.setState({ groupLock: null })}><LockKeyhole size={14} /></button>}
      {openTabs.map((tab, position) => {
        const isActive = tab.id === activeTabId;
        const isDragTarget = dragOverId === tab.id && dragged?.id !== tab.id;
        return (
          <div
            key={tab.id}
            draggable
            onDragStart={(e) => {
              dragged = { id: tab.id, group: index };
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', tab.id);
            }}
            onDragOver={(e) => {
              if (!dragged) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDragOverId(tab.id);
            }}
            onDragLeave={() => {
              setDragOverId((id) => (id === tab.id ? null : id));
            }}
            onDrop={(e) => drop(e, tab.id)}
            onDragEnd={() => {
              dragged = null;
              setDragOverId(null);
            }}
            onClick={() => setActiveTab(tab.id)}
            onAuxClick={(e) => {
              // Middle click closes the tab, like every browser/editor.
              if (e.button === 1) {
                e.preventDefault();
                void closeView(tab.id, index);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setCtxMenu({ x: e.clientX, y: e.clientY, tab });
            }}
            className={`group flex shrink-0 items-center h-[32px] pl-3 pr-2 gap-2 cursor-pointer min-w-[110px] max-w-[220px] rounded-t-[11px] border border-b-0 transition-colors
              ${isActive
                ? `bg-forge-tab-active border-forge-gold/30 text-forge-text-strong font-medium ${focused ? 'forge-tab-active' : ''}`
                : 'border-transparent text-forge-text-tab hover:bg-forge-accent/5 hover:text-forge-text'}
              ${isDragTarget ? 'shadow-[inset_2px_0_0_0_theme(colors.forge-ember)]' : ''}
            `}
          >
            {tab.isUnsaved && !tab.gitDiff && (
              <div className="w-[7px] h-[7px] rounded-full bg-forge-accent flex-shrink-0" />
            )}
            {tab.notebook && <NotebookText size={13} className="shrink-0 text-forge-gold" />}
            {!tab.notebook && !tab.extension && !tab.webview && !tab.gitDiff && <ResourceIcon name={tab.name} language={tab.language}
              parent={tab.path.split(/[\\/]/).slice(-2, -1)[0]} />}
            {tab.gitDiff && (
              <GitBranch size={12} className="text-forge-accent flex-shrink-0" />
            )}
            {(tab.extension || tab.webview) && (
              <Blocks size={12} className="text-forge-accent flex-shrink-0" />
            )}

            <button
              role="tab" aria-selected={isActive} tabIndex={isActive || (!hasActiveTab && position === 0) ? 0 : -1}
              title={`${tab.webview?.owner ?? tab.virtual?.owner ?? displayPath(tab.path)}${tab.isUnsaved ? ' · Sin guardar' : ''}`}
              className="min-w-0 flex-1 truncate text-left text-[12px] h-full"
              onKeyDown={(e) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
                e.preventDefault();
                const current = openTabs.findIndex((entry) => entry.id === tab.id);
                const next = e.key === 'Home' ? 0 : e.key === 'End' ? openTabs.length - 1 : (current + (e.key === 'ArrowRight' ? 1 : -1) + openTabs.length) % openTabs.length;
                setActiveTab(openTabs[next].id);
                const buttons = e.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
                buttons?.[next]?.focus();
              }}
            >
              {tab.name}
            </button>

            {tab.pinned ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  togglePinTab(tab.id);
                }}
                title="Desanclar" aria-label={`Desanclar ${tab.name}`}
                className="p-0.5 flex-shrink-0 opacity-70 hover:opacity-100"
              >
                <Pin size={12} />
              </button>
            ) : (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  void closeView(tab.id, index);
                }}
                className={`tab-close p-0.5 flex-shrink-0
                  ${isActive ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-70 group-focus-within:opacity-70 focus-visible:opacity-100 hover:!opacity-100'}
                `}
                title={`Cerrar ${tab.name}`} aria-label={`Cerrar ${tab.name}`}
              >
                <X size={14} />
              </button>
            )}
          </div>
        );
      })}
      {ctxMenu && (
        <TabContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          tab={ctxMenu.tab}
          index={index}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
      <GroupActions index={index} />
    </div>
  );
}

/** Splitting, and once split, the arrangement of both groups. */
function GroupActions({ index }: { index: number }) {
  const split = useStore((s) => s.editorGroups.length > 1);
  const last = useStore((s) => s.editorGroups.length - 1 === index);
  const direction = useStore((s) => s.splitDirection);
  const divisible = useStore((s) => s.openTabs.length > 1 || s.openTabs.some((tab) => !singleView(tab)));
  const { splitEditor, setSplitDirection, joinEditorGroups } = useStore.getState();
  if (!last) return null;
  const action = (label: string, icon: React.ReactNode, run: () => void, disabled = false) => (
    <button type="button" className="forge-toolbar-button disabled:opacity-40" title={label} aria-label={label}
      disabled={disabled} onClick={run}>{icon}</button>
  );
  return (
    <div data-area-actions className="shrink-0 flex items-center gap-0.5 px-1.5">
      {!split && action('Dividir el editor (Ctrl+\\)', <Columns2 size={14} />, () => splitEditor('row'), !divisible)}
      {split && (direction === 'row'
        ? action('Poner un editor debajo del otro', <Rows2 size={14} />, () => setSplitDirection('column'))
        : action('Poner un editor al lado del otro', <Columns2 size={14} />, () => setSplitDirection('row')))}
      {split && action('Unir los editores', <Square size={13} />, joinEditorGroups)}
    </div>
  );
}
