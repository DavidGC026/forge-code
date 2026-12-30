import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { TreeViewInfo } from '../../../electron/extensions/domain/trees';
import { ToolbarActions, useMenuEntries, matchingMenu } from './ActionsMenu';

export function ViewHeader({ view, opened, toggle, children }: {
  view: TreeViewInfo; opened: boolean; toggle(): void; children?: ReactNode;
}) {
  const actions = useMenuEntries('view/title');
  const menu = matchingMenu(actions, { view: view.id, viewContainer: view.container });
  const title = view.title || view.name;
  const Chevron = opened ? ChevronDown : ChevronRight;

  return (
    <div className="flex items-center gap-0.5 px-1.5 min-h-[30px] select-none">
      <button aria-expanded={opened} title={[title, view.description, view.owner].filter(Boolean).join(' · ')}
        className="group flex flex-1 min-w-0 items-center gap-1.5 py-1 text-left text-forge-text-dim hover:text-forge-text-strong"
        onClick={toggle}>
        <Chevron size={14} className="shrink-0" />
        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold">{title}</span>
        {view.description && <span className={'truncate text-[11px] font-normal ' + (menu.length && opened ? 'tree-view-subtitle' : '')}>{view.description}</span>}
        {view.badge && <span className="shrink-0 text-[10px] tabular-nums text-forge-gold bg-forge-gold/10 rounded-full px-1.5"
          title={view.badge.tooltip}>{view.badge.value}</span>}
      </button>
      {opened && <ToolbarActions label={'Acciones de ' + title} items={menu} />}
      {children}
    </div>
  );
}
