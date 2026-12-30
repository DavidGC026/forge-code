import { Check, Power, RotateCcw, ArrowUpCircle, ChevronRight, Braces, Palette } from 'lucide-react';
import { useStore } from '../../store';
import { matches, selectInstalled, type ExtensionFilter } from '../../extensions/extensionSearch';
import { summarizeExtensionRuntime } from '../../extensions/hostStatus';
import type { InstalledExtension } from '../../types';
import { ExtensionIcon, tool } from './ExtensionIcon';
import { SshPermission } from './SshPermission';

function Runtime({ item }: { item: InstalledExtension }) {
  const report = useStore(s => s.extensionActivation);
  const safeMode = useStore(s => s.safeMode.active);
  const stopped = useStore(s => s.extensionHostState?.status === 'disabled');
  const placement = item.placement;
  const runtime = summarizeExtensionRuntime(report, item.id);
  const label = !item.enabled ? 'Deshabilitada' : safeMode ? 'Modo seguro'
    : placement?.target === 'blocked' ? 'Bloqueada'
    : placement?.target === 'declarative' ? 'Declarativa'
    : stopped ? 'Proceso detenido' : runtime.state === 'failed' ? 'Falló' : runtime.state === 'active' ? 'Activa' : 'En espera';
  const color = label === 'Activa' ? 'bg-forge-success' : label === 'Falló' ? 'bg-forge-danger'
    : ['Bloqueada', 'Modo seguro', 'Proceso detenido'].includes(label) ? 'bg-forge-gold' : 'bg-forge-text-dim/60';
  return <span className="inline-flex gap-1.5 items-center shrink-0" title={runtime.error?.message ?? placement?.reason}>
    <span className={'h-1.5 w-1.5 rounded-full ' + color} />{label}
  </span>;
}

function Row({ item }: { item: InstalledExtension }) {
  const selected = useStore(s => s.activeTabId === 'extension:' + item.id);
  const open = useStore(s => s.openExtensionDetail);
  const busy = useStore(s => s.extBusy);
  const toggle = useStore(s => s.setExtensionEnabled);
  const staged = useStore(s => s.updateStatus.staged.some(update => update.id === item.id));
  const latest = useStore(s => s.extensionUpdates[item.id]);
  const update = useStore(s => s.updateExtension);
  const rollback = useStore(s => s.rollbackExtension);
  const label = (item.enabled ? 'Deshabilitar ' : 'Habilitar ') + item.displayName;
  return <li className={'relative border-l-2 px-2 py-2.5 ' +
    (selected ? 'border-forge-accent bg-forge-wash/[.06]' : 'border-transparent hover:bg-forge-wash/[.035]')}>
    <div className="flex gap-1 items-start">
      <button aria-label={'Abrir ficha de ' + item.displayName} aria-current={selected || undefined}
        onClick={() => open(item)} title={item.id + ' · ' + item.version}
        className="min-w-0 flex-1 text-left flex items-start gap-2 rounded focus-visible:outline-forge-accent">
        <ExtensionIcon label={item.displayName} />
        <span className="flex-1 min-w-0">
          <span className="block truncate text-[12px] font-medium text-forge-text-strong">{item.displayName}</span>
          <span className="flex items-center gap-2 mt-0.5 text-[10px] text-forge-text-dim">
            <span className="truncate">{item.publisher}</span><Runtime item={item} />
          </span>
        </span>
      </button>
      <button aria-label={label} title={label} className={tool} disabled={busy} onClick={() => void toggle(item.id, !item.enabled)}>
        <Power size={13} className={item.enabled ? '' : 'text-forge-gold'} />
      </button>
    </div>
    <div className="pl-10 mt-1 flex items-center flex-wrap gap-x-2 gap-y-1 text-[10px] text-forge-text-dim">
      <span className="truncate font-mono max-w-full" title={item.version}>v{item.version}</span>
      {staged && <span className="text-forge-success">Preparada</span>}
      {latest && <button onClick={() => void update(item.id)} disabled={busy} aria-label={'Actualizar ' + item.displayName + ' a ' + latest}
        className="flex items-center gap-1 font-medium text-forge-accent hover:underline disabled:opacity-50">
        <ArrowUpCircle size={11}/> Actualizar a {latest}
      </button>}
      {item.previousVersion && <button onClick={() => void rollback(item.id)} disabled={busy}
        aria-label={'Revertir ' + item.displayName + ' a ' + item.previousVersion}
        className="inline-flex items-center gap-1 hover:text-forge-text hover:underline disabled:opacity-50">
        <RotateCcw size={10}/>{item.previousVersion === latest ? 'Copia local ' : 'Volver a '}{item.previousVersion}
      </button>}
    </div>
    {item.placement?.ssh && <SshPermission extension={item} />}
  </li>;
}

export function BuiltinList({ query }: { query: string }) {
  const theme = useStore(s => s.activeTheme);
  const setTheme = useStore(s => s.setColorTheme);
  const formatter = useStore(s => s.defaultFormatter);
  const setFormatter = useStore(s => s.setDefaultFormatter);
  const entries = [
    { name: 'Forge Dark', description: 'Tema de color', Icon: Palette, selected: theme === 'forge-dark',
      choose: () => void setTheme('forge-dark') },
    { name: 'Formateador integrado', description: 'Proveedor de Monaco', Icon: Braces, selected: formatter === 'builtin',
      choose: () => setFormatter('builtin') },
  ].filter(entry => matches(query, entry.name, entry.description));
  return <div className="px-3">
    <p className="text-forge-text-dim text-[11px] my-2">Funciones incluidas con Forge Code</p>
    {entries.map(({ name, description, Icon, selected, choose }) =>
      <button key={name} onClick={choose} aria-pressed={selected}
        className="flex items-center gap-2 text-xs w-full py-2 px-1.5 rounded hover:bg-forge-wash/5 text-left">
        <Icon size={15} className="text-forge-gold" />
        <span className="flex-1 min-w-0">{name}<span className="block text-[11px] text-forge-text-dim mt-0.5">{description}</span></span>
        {selected ? <Check size={13} className="text-forge-accent" /> : <span className="text-[11px] text-forge-text-dim">Usar</span>}
      </button>)}
    {!entries.length && <p className="text-[12px] py-2">Sin coincidencias.</p>}
  </div>;
}

export function InstalledList({ filter, query, discover }: { filter: ExtensionFilter; query: string; discover(): void }) {
  const installed = useStore(s => s.installedExtensions);
  const updates = useStore(s => s.extensionUpdates);
  const items = selectInstalled(installed, filter, query, updates);
  return <>
    <ul className="divide-y divide-forge-border/50">{items.map(item => <Row key={item.id} item={item}/>)}</ul>
    {!items.length && filter !== 'updates' && <p className="px-3 mt-4 mb-2 text-[12px] text-forge-text-dim">
      {query ? 'Sin coincidencias.' :
        !installed.length ? 'Todavía no hay extensiones instaladas.' : 'Sin extensiones en este filtro.'}
    </p>}
    {filter !== 'updates' && (!items.length || query) && <button onClick={discover} className="mx-3 my-2 text-[12px] text-forge-accent flex gap-1 items-center hover:underline">
      Buscar en Open VSX <ChevronRight size={12}/>
    </button>}
  </>;
}
