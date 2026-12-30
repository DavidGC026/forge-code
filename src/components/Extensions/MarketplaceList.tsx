import { useEffect } from 'react';
import { Loader2, Download, Star, Check, ShieldCheck, ArrowDown, RefreshCw } from 'lucide-react';
import { useStore } from '../../store';
import type { MarketplaceExtension } from '../../types';
import { count, ExtensionIcon, tool } from './ExtensionIcon';

function Result({ item }: { item: MarketplaceExtension }) {
  const selected = useStore(s => s.activeTabId === 'extension:' + item.id);
  const open = useStore(s => s.openExtensionDetail);
  const busy = useStore(s => s.extBusy);
  const install = useStore(s => s.installExtensionById);
  const installed = useStore(s => s.installedExtensions.some(entry => entry.id === item.id));
  const label = 'Instalar ' + item.displayName;
  return <li className={'flex items-start gap-1 border-l-2 px-2 py-2.5 ' +
    (selected ? 'border-forge-accent bg-forge-wash/[.06]' : 'border-transparent hover:bg-forge-wash/[.035]')}>
    <button className="min-w-0 flex-1 text-left flex gap-2 rounded focus-visible:outline-forge-accent"
      onClick={() => open(item)} aria-label={'Abrir ficha de ' + item.id} aria-current={selected || undefined}>
      <ExtensionIcon label={item.displayName} icon={item.iconUrl}/>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium text-forge-text-strong" title={item.displayName}>{item.displayName}</span>
        <span className="flex items-center gap-1 text-forge-text-dim text-[10px] mt-0.5">
          <span className="truncate" title={item.id}>{item.namespace}</span>
          {item.verified && <ShieldCheck size={11} aria-label="Editor verificado por Open VSX" className="text-forge-success shrink-0"/>}
          <span className="flex items-center gap-1 ml-auto"><Download size={10}/>{count.format(item.downloadCount)}</span>
          {item.averageRating !== null && <span className="ml-1 flex items-center gap-0.5"><Star size={10} className="text-forge-gold"/>{item.averageRating.toFixed(1)}</span>}
        </span>
        {item.deprecated && <span className="block mt-1 text-[10px] text-forge-gold">Obsoleta</span>}
        {item.description && <span className="line-clamp-2 text-[11px] leading-snug mt-1 text-forge-text/80 break-words">{item.description}</span>}
      </span>
    </button>
    {installed ? <span title="Instalada" aria-label="Instalada" className="h-6 w-6 inline-flex items-center justify-center text-forge-success"><Check size={13}/></span> :
      <button disabled={busy || item.deprecated} onClick={() => void install(item.id)}
        aria-label={label} title={label + ' · Versión estable compatible'} className={tool + ' bg-forge-accent/10'}>
        <Download size={13} className="text-forge-accent"/>
      </button>}
  </li>;
}

const size = 24;
export default function MarketplaceList({ query }: { query: string }) {
  const results = useStore(s => s.marketplaceResults);
  const busy = useStore(s => s.marketplaceBusy);
  const error = useStore(s => s.marketplaceError);
  const search = useStore(s => s.searchMarketplace);
  const clear = useStore(s => s.clearMarketplace);
  const current = useStore(s => s.marketplaceQuery);
  useEffect(() => {
    const timer = window.setTimeout(() => void search(query, size), query ? 280 : 0);
    return () => { window.clearTimeout(timer); clear(); };
  }, [query, search, clear]);

  const loading = busy || query !== current;
  const hasRows = results.extensions.length > 0;
  return <section aria-label="Resultados de Open VSX" aria-busy={loading}>
    {hasRows && <div className="px-3 py-1 mt-1 flex justify-between text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold">
      <span>{query ? 'Resultados' : 'Explorar'}</span><span>{results.extensions.length} de {results.total.toLocaleString('es-MX')}</span>
    </div>}
    <ul className="divide-y divide-forge-border/50">
      {results.extensions.map(item => <Result key={item.id} item={item} />)}
    </ul>
    <div className="text-[12px] text-forge-text-dim p-3" aria-live="polite">
      {loading ? <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={13}/> Buscando…</span>
        : error ? <><p className="break-words">{error}</p>
          <button className="mt-2 flex items-center gap-1.5 text-forge-accent hover:underline" onClick={() => void search(query, size, results.nextOffset !== null)}>
            <RefreshCw size={12}/> Reintentar
          </button></> :
          results.nextOffset !== null ? <button className="w-full py-1.5 rounded flex items-center gap-1.5 justify-center bg-forge-wash/5 hover:bg-forge-wash/10 text-forge-text"
            onClick={() => void search(query, size, true)}><ArrowDown size={13}/> Ver más</button> :
          !hasRows && 'No se encontraron extensiones.'}
    </div>
  </section>;
}
