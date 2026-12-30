import { useEffect, useState } from 'react';
import { AlertTriangle, Download, ShieldCheck, Star } from 'lucide-react';
import type { MarketplaceExtension } from '../types';
import { useStore } from '../store';
import { count, ExtensionIcon } from './Extensions/ExtensionIcon';
import ExtensionSettingsSection from './ExtensionSettingsSection';
import ExtensionContributionsSection from './ExtensionContributionsSection';
import InstalledOverview from './Extensions/InstalledOverview';
import CatalogView from './Extensions/CatalogView';
import { PackageUpdates } from './Extensions/Updates';
import { InstalledActions } from './Extensions/InstalledActions';

const pages = { overview: 'Resumen', commands: 'Comandos', settings: 'Configuración', catalog: 'Versiones y documentación' };
type Page = keyof typeof pages;

export default function ExtensionDetailView({ extension }: { extension: MarketplaceExtension }) {
  const id = extension.id;
  const local = useStore(s => s.installedExtensions.find(entry => entry.id === id));
  const safe = useStore(s => s.safeMode.active);
  const [selected, select] = useState<Page>(local ? 'overview' : 'catalog');
  const [removed, setRemoved] = useState(!!local);
  useEffect(() => { if (local) setRemoved(true); }, [local]);
  const hasSettings = useStore(s => s.extensionConfiguration.some(entry => entry.ownerId === id));
  const item = local ?? extension;
  const tabs: Page[] = ['overview'];
  if (local?.commands.length) tabs.push('commands');
  if (hasSettings) tabs.push('settings');
  tabs.push('catalog');
  const visible = !local ? 'catalog' : tabs.includes(selected) ? selected : 'overview';

  return <div className="w-full h-full overflow-y-auto sidebar-scroll bg-forge-editor select-text text-forge-text">
    <article aria-label={'Ficha de ' + item.displayName} className="max-w-[860px] mx-auto px-[clamp(16px,4%,36px)] pt-6 pb-10">
      <header className="mb-5">
        <div className="flex gap-4 items-center">
          <ExtensionIcon label={item.displayName} icon={extension.iconUrl} large/>
          <div className="min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
              <h1 className="text-[20px] font-semibold leading-tight text-forge-text-strong [overflow-wrap:anywhere]">{item.displayName}</h1>
              {extension.verified && <ShieldCheck size={15} className="text-forge-success" aria-label="Editor verificado por Open VSX"/>}
              {local && <span className="font-mono text-[11px] text-forge-text-dim break-all">v{local.version}</span>}
            </div>
            <div className="mt-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] text-forge-text-dim">
              <code className="break-all">{id}</code>
              {local ? <span className={local.enabled && !safe ? 'text-forge-success' : 'text-forge-gold'}>
                {!local.enabled ? 'Deshabilitada' : safe ? 'Modo seguro' : 'Habilitada'}
              </span> : <>
                {extension.downloadCount > 0 && <span className="flex gap-1 items-center"><Download size={11}/>{count.format(extension.downloadCount)} descargas</span>}
                {extension.averageRating !== null && <span className="flex items-center gap-1">
                  <Star size={11} className="text-forge-gold"/>{extension.averageRating.toFixed(1)}
                </span>}
              </>}
              {extension.deprecated && <span className="flex items-center gap-1 text-forge-warning"><AlertTriangle size={12}/> Obsoleta</span>}
            </div>
          </div>
        </div>
        {item.description && <p className="mt-4 text-[13px] leading-relaxed break-words">{item.description}</p>}
        {local && <><InstalledActions item={local}/><PackageUpdates id={local.id}/></>}
      </header>
      {local && <nav aria-label="Secciones de la extensión" className="flex flex-wrap gap-x-5 border-b border-forge-border mb-5">
        {tabs.map(page => <button key={page} onClick={() => select(page)} aria-current={visible === page ? 'page' : undefined}
          className={'text-[12px] py-2 border-b-2 focus-visible:outline-forge-accent ' + (visible === page
            ? 'border-forge-accent text-forge-text-strong' : 'border-transparent text-forge-text-dim hover:text-forge-text-strong')}>
          {pages[page]}
        </button>)}
      </nav>}
      {local && visible === 'overview' && <InstalledOverview item={local}/>}
      {local && visible === 'commands' && <ExtensionContributionsSection extension={local}/>}
      {local && visible === 'settings' && <ExtensionSettingsSection extensionId={id}/>}
      {visible === 'catalog' && (removed && !local ? <div className="text-[12px]">
        <p>Se desinstaló la extensión.</p>
        <button className="mt-3 text-forge-accent hover:underline" onClick={() => setRemoved(false)}>Consultar en Open VSX</button>
      </div> : <CatalogView id={id} current={local?.version} afterInstall={() => select('overview')}/>)}
    </article>
  </div>;
}
