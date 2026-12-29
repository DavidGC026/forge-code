import { useRef, useState } from 'react';
import { ChevronDown, FileArchive, Filter, Lightbulb, Loader2, Palette, RefreshCw, Search, UserCircle, X } from 'lucide-react';
import { useStore } from '../store';
import { filters, parseSearch, type ExtensionFilter } from '../extensions/extensionSearch';
import { showProfiles } from './Extensions/Profiles';
import { tool } from './Extensions/ExtensionIcon';
import { BuiltinList, InstalledList } from './Extensions/InstalledList';
import { UpdateOptions } from './Extensions/Updates';
import Recommendations from './Extensions/Recommendations';
import MarketplaceList from './Extensions/MarketplaceList';
import ThemePicker from './Extensions/ThemePicker';
import SshProfileButton from './Extensions/SshProfile';
import WorkspaceTrustBanner from './WorkspaceTrustBanner';
import ExtensionHostStatus from './ExtensionHostStatus';

export default function ExtensionsPanel() {
  const total = useStore(s => s.installedExtensions.length);
  const busy = useStore(s => s.extBusy);
  const error = useStore(s => s.extError);
  const install = useStore(s => s.installVsixExtension);
  const updates = useStore(s => s.extensionUpdates);
  const check = useStore(s => s.checkExtensionUpdates);
  const checking = useStore(s => s.updateStatus.checking);
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<ExtensionFilter>('installed');
  const [themes, setThemes] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const { filter, query } = parseSearch(search, scope);
  const pending = Object.keys(updates).length;
  const recommended = filter === 'recommended';
  const market = filter === 'market';
  const choose = (value: ExtensionFilter, keep = true) => {
    const tag = value === 'market' || value === 'installed' ? '' : '@' + value + ' ';
    setSearch(tag + (keep ? query : ''));
    setScope(value === 'market' ? 'market' : 'installed');
    setThemes(false);
    scroll.current?.scrollTo(0, 0);
  };
  const refresh = async () => {
    choose('updates', false);
    await check();
  };
  const tab = (selected: boolean) => 'py-1.5 px-1.5 border-b-2 text-[11px] focus-visible:outline-forge-accent ' +
    (selected ? 'text-forge-text-strong border-forge-accent' : 'text-forge-text-dim border-transparent hover:text-forge-text-strong');
  return <div className="flex-1 flex flex-col overflow-hidden select-none text-forge-text">
    <header className="px-3 pt-1 shrink-0 border-b border-forge-border/70">
      <div className="flex items-center gap-1 h-8">
        <h2 className="flex-1 truncate uppercase tracking-wider text-[11px] text-forge-text-dim">Extensiones</h2>
        {busy && <Loader2 className="animate-spin text-forge-accent" aria-label="Aplicando cambios" size={12}/>}
        <button className={tool} title="Instalar desde VSIX" aria-label="Instalar desde VSIX" disabled={busy} onClick={() => void install()}>
          <FileArchive size={13}/><span className="text-[10px]">VSIX</span>
        </button>
        <button className={tool} disabled={busy || checking} onClick={() => void refresh()}
          aria-label="Buscar actualizaciones" title="Buscar actualizaciones">
          <RefreshCw size={13} className={checking ? 'animate-spin' : ''}/>
        </button>
        <button aria-pressed={themes} className={tool + ' aria-pressed:bg-white/10'} aria-label="Temas e iconos" title="Temas e iconos"
          onClick={() => { setThemes(!themes); scroll.current?.scrollTo(0, 0); }}><Palette size={14}/></button>
        {window.electronAPI?.profiles && <button className={tool} aria-label="Administrar perfiles" title="Administrar perfiles"
          onClick={showProfiles}><UserCircle size={14}/></button>}
      </div>
      <div className="flex gap-1 items-center border border-forge-border bg-forge-input rounded pl-2 my-1 focus-within:border-forge-accent/80">
        <Search size={13} className="shrink-0 text-forge-text-dim"/>
        <input value={search} ref={input} type="text" maxLength={256} aria-label="Buscar extensiones"
          placeholder={market ? 'Buscar en Open VSX' : 'Filtrar extensiones'}
          onChange={e => { setSearch(e.target.value); setThemes(false); scroll.current?.scrollTo(0, 0); }}
          onKeyDown={e => { if (e.key === 'Escape') { setSearch(''); setThemes(false); } }}
          className="flex-1 min-w-0 bg-transparent outline-none text-[12px] py-1.5 pl-0.5 placeholder:text-forge-text-dim"/>
        {search && <button className={tool} aria-label="Limpiar búsqueda" onClick={() => {
          setSearch(''); input.current?.focus();
        }}><X size={12}/></button>}
        <label title="Filtrar extensiones" className={tool + ' relative cursor-pointer mr-0.5'}>
          <Filter size={12} className={!market && filter !== 'installed' ? 'text-rose-300' : ''}/>
          <ChevronDown size={10}/>
          <select aria-label="Filtrar extensiones" value={filter} onChange={e => choose(e.target.value as ExtensionFilter)}
            className="absolute inset-0 opacity-0 cursor-pointer w-full text-[12px] bg-forge-input text-forge-text">
            {Object.entries(filters).map(([key, text]) => <option key={key} value={key}>{text}{key === 'market' ? '' : ' · @' + key}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button className={tab(!market && !themes && !recommended)} onClick={() => choose('installed')}
          aria-pressed={!market && !themes && !recommended} aria-label="Instaladas">Instaladas
          <span className="ml-1 text-forge-text-dim">{total}</span>
        </button>
        <button className={tab(market && !themes)} aria-pressed={market && !themes} onClick={() => choose('market')}>Open VSX</button>
        <button className={tab(recommended && !themes)} aria-label="Recomendadas" title="Recomendadas por el proyecto"
          aria-pressed={recommended && !themes} onClick={() => choose('recommended')}><Lightbulb size={13}/></button>
        {pending > 0 && filter !== 'updates' && <button onClick={() => choose('updates', false)}
          aria-label={'Ver ' + pending + ' actualizaciones'} title="Actualizaciones disponibles"
          className="ml-auto text-[10px] px-1.5 rounded bg-forge-accent/15 text-rose-300">{pending}</button>}
      </div>
    </header>
    {error && <div className="flex items-start gap-1 p-2 bg-red-400/10 text-[11px] text-red-200">
      <p role="alert" className="flex-1 min-w-0 break-words max-h-16 overflow-y-auto">{error}</p>
      <button aria-label="Cerrar aviso" className={tool} onClick={() => useStore.setState({ extError: null })}><X size={12}/></button>
    </div>}
    <div ref={scroll} className="flex-1 min-h-0 overflow-y-auto sidebar-scroll pb-3">
      {!market && !themes && <div className="px-3 pb-2"><WorkspaceTrustBanner/><SshProfileButton/><ExtensionHostStatus/></div>}
      {!market && !themes && filter !== 'installed' && <div className="px-3 flex items-center justify-between gap-2 text-[11px] text-forge-text-dim">
        <span>{filters[filter]}</span>
        <button className={tool} title="Quitar filtro" aria-label="Quitar filtro" onClick={() => choose('installed')}><X size={12}/></button>
      </div>}
      {themes ? <ThemePicker/> : market ? <MarketplaceList query={query}/> :
        recommended ? <Recommendations query={query}/> : filter === 'builtin' ? <BuiltinList query={query}/> :
        <>
          {filter === 'updates' && <UpdateOptions/>}
          <InstalledList filter={filter} query={query} discover={() => choose('market')}/>
        </>}
    </div>
  </div>;
}
