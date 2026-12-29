import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, RefreshCw } from 'lucide-react';
import type { TreeViewInfo } from '../../../electron/extensions/domain/trees';
import { treeRequest } from '../../extensions/treeCatalog';
import { TreeRows } from '../../extensions/treeRows';
import { ToolbarActions, useMenuEntries, matchingMenu } from './ActionsMenu';
import { TreeList } from './TreeList';

function TreeSection({ view }: { view: TreeViewInfo }) {
  const [opened, setOpened] = useState(!view.visibility);
  const [unavailable, setUnavailable] = useState(false);
  const [model, setModel] = useState<TreeRows>();
  const choices = useRef(new Map<string, boolean>());
  const lastFocus = useRef<string>();
  const actions = useMenuEntries('view/title');
  const menu = matchingMenu(actions, { view: view.id, viewContainer: view.container });
  const title = view.title || view.name;
  const Chevron = opened ? ChevronDown : ChevronRight;

  useEffect(() => {
    if (!opened) return;
    let active = true;
    setUnavailable(false);
    void treeRequest(view, { action: 'visible', visible: true }).then(result => {
      if (active && !result) setUnavailable(true);
    });
    return () => {
      active = false;
      void treeRequest(view, { action: 'visible', visible: false });
    };
  }, [opened, view.key]);

  useEffect(() => {
    if (!view.ready || !opened) return;
    const rows = new TreeRows(view, treeRequest, choices.current);
    setModel(rows);
    rows.start(lastFocus.current);
    return () => {
      lastFocus.current = rows.snapshot().active?.path;
      rows.dispose();
    };
  }, [opened, view.ready, view.key, view.revision, view.multi]);

  return (
    <section className="[container-type:inline-size] border-t border-forge-border/60 text-[12px] text-forge-text">
      <div className="flex items-center gap-0.5 px-1.5 min-h-[30px] select-none">
        <button aria-expanded={opened} title={[title, view.description, view.owner].filter(Boolean).join(' · ')}
          className="group flex flex-1 min-w-0 items-center gap-1.5 py-1 text-left text-forge-text-dim hover:text-forge-text-strong"
          onClick={() => setOpened(value => !value)}>
          <Chevron size={14} className="shrink-0" />
          <span className="truncate text-[11px] uppercase tracking-wide font-semibold">{title}</span>
          {view.description && <span className={'truncate text-[11px] font-normal ' + (menu.length && opened ? 'tree-view-subtitle' : '')}>{view.description}</span>}
          {view.badge && <span className="shrink-0 text-[10px] tabular-nums text-forge-gold bg-forge-gold/10 rounded-full px-1.5"
            title={view.badge.tooltip}>{view.badge.value}</span>}
        </button>
        {opened && <ToolbarActions label={'Acciones de ' + title} items={menu} />}
        {opened && view.ready && <>
          {view.collapseAll && <button title="Contraer todo" aria-label="Contraer todo"
            onClick={() => model?.collapseAll()} className="p-1 rounded text-forge-text-dim hover:bg-white/10">
            <ChevronsDownUp size={14} /></button>}
          <button title="Actualizar" aria-label={'Actualizar ' + title}
            onClick={() => void treeRequest(view, { action: 'refresh' })}
            className="p-1 rounded text-forge-text-dim hover:bg-white/10"><RefreshCw size={13} /></button>
        </>}
      </div>
      {opened && <div className="pb-1">
        {view.message && <div className="px-4 pb-2 whitespace-pre-wrap break-words text-forge-text-dim">{view.message}</div>}
        {view.ready && model ? <TreeList view={view} model={model} title={title} id={view.key} multi={view.multi} />
          : <p className="px-4 py-1 text-forge-text-dim" role="status">
            {unavailable ? 'La extensión no registró la vista.' : 'Activando extensión…'}
          </p>}
      </div>}
    </section>
  );
}

export default function TreeViews({ views, title }: { views: TreeViewInfo[]; title?: string }) {
  return (
    <div className={'overflow-y-auto sidebar-scroll min-h-0 ' + (title ? 'flex-1' : 'shrink-0 max-h-[40%]')}>
      {title && <h2 className="text-[12px] px-4 py-3 font-semibold text-forge-text-strong truncate">{title}</h2>}
      {views.map(view => <TreeSection key={view.key} view={view} />)}
    </div>
  );
}
