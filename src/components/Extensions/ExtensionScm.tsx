import { useState } from 'react';
import { ChevronDown, ChevronRight, GitCompare, GitFork, Check } from 'lucide-react';
import { SCM_LIMITS, type ScmAction, type ScmSource } from '../../../electron/extensions/domain/scm';
import { useSnapshot } from '../../extensions/useSnapshot';
import { scmRequest } from '../../extensions/scm';
import type { ResolvedMenuItem } from '../../extensions/menus';
import { ActionsMenu, matchingMenu, ToolbarActions, useMenuEntries } from './ActionsMenu';
import { Label } from './ExtensionStatus';
import { ProductIcon } from './ProductIcon';

type Props = { source: ScmSource; trusted: boolean };
type Menu = {
  group: number; file?: number; items: ResolvedMenuItem[]; revision: number; x: number; y: number;
};
const toggle = 'flex gap-1.5 min-w-0 items-center text-left flex-1 hover:text-forge-text-strong';
const shortcut = 'text-forge-text-dim hover:text-forge-text-strong hover:bg-white/5 disabled:opacity-50 rounded p-1';
const Arrow = ({ open }: { open: boolean }) => open ? <ChevronDown size={13} /> : <ChevronRight size={13} />;

function Changes({ source, trusted }: Props) {
  const [expanded, expand] = useState(true);
  const [collapsed, fold] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [menu, show] = useState<Menu>();
  const [draft, edit] = useState(source.input);
  const input = source.input;
  const value = draft.stamp === input.stamp ? draft.value : input.value;
  const keys = { scmProvider: source.id, scmProviderRootUri: source.root };
  const own = (item: ResolvedMenuItem) => item.ownerId === source.owner;
  const titles = useMenuEntries('scm/title').filter(own);
  const groups = useMenuEntries('scm/resourceGroup/context').filter(own);
  const files = useMenuEntries('scm/resourceState/context').filter(own);
  const count = source.count ?? source.groups.reduce((sum, group) => sum + group.files.length, 0);
  const run = async (action: ScmAction) => {
    if (busy || !trusted) return;
    setError('');
    setBusy(true);
    try {
      if (!await scmRequest(source, action)) setError(action.action === 'compare'
        ? 'No se pudo comparar el original con el archivo en disco.'
        : 'La acción ya no está disponible. Revisa los cambios.');
    } finally { setBusy(false); }
  };
  const accept = () => {
    if (source.accept && input.enabled) void run({ action: 'accept', stamp: input.stamp, value });
  };
  const choose = (group?: number, file?: number) => (item: ResolvedMenuItem) =>
    void run({ action: 'menu', group, file, command: item.command });
  const context = (items: ResolvedMenuItem[], group: number, file?: number) => (e: React.MouseEvent) => {
    if (!items.length || !trusted) return;
    e.preventDefault();
    e.stopPropagation();
    show({ group, file, items, revision: source.revision, x: e.clientX, y: e.clientY });
  };
  return <section className="border-t border-forge-border/70" aria-label={source.label} aria-busy={busy}>
    <div className="flex items-center h-8 px-2 gap-1 text-forge-text">
      <button className={toggle} aria-expanded={expanded} onClick={() => expand(!expanded)} title={source.owner}>
        <Arrow open={expanded} /><GitFork className="text-forge-gold shrink-0" size={13} />
        <span className="font-medium truncate">{source.label}</span>
        {source.root && <span className="text-[11px] truncate text-forge-text-dim">{source.root}</span>}
      </button>
      <span className="text-forge-text-dim tabular-nums px-1">{count}</span>
      {trusted && <ToolbarActions label={'Acciones de ' + source.label}
        items={matchingMenu(titles, keys)} onRun={choose()} />}
    </div>
    {expanded && <>
      {!trusted && <p className="px-3 pb-2 text-forge-gold">Acciones desactivadas en modo restringido</p>}
      {trusted && input.visible && <div className="flex items-start mx-2 mb-1.5 p-1 gap-1 bg-forge-input rounded border border-forge-border focus-within:border-forge-accent">
        <textarea rows={2} spellCheck={false} disabled={!input.enabled || busy}
          placeholder={input.placeholder || 'Mensaje'} aria-label={'Mensaje de ' + source.label}
          className="w-full min-w-0 p-0.5 bg-transparent text-forge-text resize-y outline-none placeholder:text-forge-text-dim"
          value={value} maxLength={SCM_LIMITS.input} onChange={e => {
            const text = e.target.value;
            edit({ ...input, value: text });
            void scmRequest(source, { action: 'edit', value: text, stamp: input.stamp });
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); accept(); }
          }} />
        {source.accept && <button disabled={!input.enabled || busy} className={shortcut} title={source.accept + ' (Ctrl+Enter)'}
          aria-label={source.accept} onClick={accept}><Check size={15} /></button>}
      </div>}
      {trusted && !!source.buttons.length && <div className="flex flex-wrap gap-1 px-2 pb-1">
        {source.buttons.map((title, index) => <button key={index} className={shortcut + ' max-w-full text-[11px]'}
          title={title} disabled={busy} onClick={() => void run({ action: 'button', index })}><Label text={title} /></button>)}
      </div>}
      {error && <p role="alert" className="px-3 pb-2 text-forge-gold">{error}</p>}
      {source.groups.map((group, i) => {
        const open = !collapsed.includes(group.id);
        const groupKeys = { ...keys, scmResourceGroup: group.id };
        const actions = matchingMenu(groups, groupKeys);
        return <div key={group.id}>
          <div className="flex gap-1 h-7 px-2 items-center text-forge-text-dim" onContextMenu={context(actions, i)}>
            <button className={toggle} aria-expanded={open}
              onClick={() => fold(open ? [...collapsed, group.id] : collapsed.filter(id => id !== group.id))}>
              <Arrow open={open} /><span className="truncate">{group.label}</span>
              <span className="text-[11px] tabular-nums">{group.files.length}</span>
            </button>
            {trusted && <ToolbarActions label={'Acciones de ' + group.label} items={actions} onRun={choose(i)} />}
          </div>
          {open && group.files.map((file, j) => {
            const items = matchingMenu(files, { ...groupKeys, scmResourceState: file.context });
            return <div key={j} className="flex items-center gap-1 h-7 pl-7 pr-2 hover:bg-white/5"
              onContextMenu={context(items, i, j)}>
              <button className={toggle + (file.faded ? ' opacity-60' : '')} title={file.tooltip || file.label}
                disabled={busy || !trusted} onClick={() => void run({ action: 'open', group: i, file: j })}>
                <ProductIcon name={file.icon || 'file'} fallback="file" className="text-forge-gold shrink-0" />
                <span className={'truncate ' + (file.strike ? 'line-through' : '')}>{file.label}</span>
                <span className="truncate text-forge-text-dim text-[11px]">{file.directory}</span>
              </button>
              {source.diff && trusted && <button disabled={busy} className={shortcut}
                title={'Comparar ' + file.label} onClick={() => void run({ action: 'compare', group: i, file: j })}>
                <GitCompare size={13} />
              </button>}
              {trusted && <ToolbarActions label={'Acciones de ' + file.label} items={items} onRun={choose(i, j)} />}
            </div>;
          })}
        </div>;
      })}
      {source.limited && <p className="px-3 py-1.5 text-forge-gold">Se muestran los primeros {SCM_LIMITS.files} archivos.</p>}
      {menu && menu.revision === source.revision && trusted &&
        <ActionsMenu label="Acciones de cambios" anchor={menu} items={menu.items}
          run={choose(menu.group, menu.file)} close={() => show(undefined)} />}
    </>}
  </section>;
}

export default function ExtensionScm() {
  const state = useSnapshot(window.electronAPI?.ext?.scm);
  if (!state?.sources.length) return null;
  return <div className="shrink-0 max-h-[50%] overflow-y-auto sidebar-scroll text-[12px] text-forge-text">
    {state.sources.map(source => <Changes key={source.key} source={source} trusted={state.trusted} />)}
  </div>;
}
