import { useEffect, useState } from 'react';
import { Download, Loader2, ExternalLink, RefreshCw } from 'lucide-react';
import type { CatalogVersion } from '../../../electron/extensions/domain/catalog';
import { FORGE_VSCODE_API_VERSION } from '../../../electron/extensions/domain/vscode-engine';
import type { MarketplaceExtensionDetail } from '../../types';
import { getCatalogDetail } from '../../extensions/catalogClient';
import { useStore } from '../../store';
import { cleanIpcError } from '../../store/utils/ipcError';
import { action, primary } from './ExtensionIcon';
import { MarkdownView, openExternal } from './Readme';
import PackageMembers from './PackageMembers';

function Documentation({ data }: { data: MarketplaceExtensionDetail }) {
  const links = [
    ['Open VSX', 'https://open-vsx.org/extension/' + data.namespace + '/' + data.name],
    ['Repositorio', data.repository], ['Sitio web', data.homepage], ['Incidencias', data.bugs],
  ];
  const date = data.lastUpdated ? new Date(data.lastUpdated) : null;
  return <div className="min-w-0">
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] mb-3 text-forge-text-dim">
      {date && Number.isFinite(+date) && <span>Publicada el {date.toLocaleDateString('es-MX', { dateStyle: 'medium' })}</span>}
      {data.license && <span>Licencia {data.license}</span>}
      {data.publishedBy && <span>Publicó {data.publishedBy}</span>}
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-2 mb-5">
      {links.map(([title, url]) => url && <button key={title} onClick={() => openExternal(url)}
        title={url} className="flex items-center gap-1 text-forge-accent text-[12px] hover:underline">
        {title}<ExternalLink size={11}/>
      </button>)}
    </div>
    <PackageMembers title="Dependencias" members={data.extensionDependencies}/>
    <PackageMembers title="Incluidas en el paquete" members={data.extensionPack}/>
    <section className="pt-1 border-t border-forge-border [overflow-wrap:anywhere]" aria-label="Documentación">
      {data.readme ? <MarkdownView source={data.readme}/> :
        <p className="py-4 text-[12px] text-forge-text-dim">No hay documentación disponible para esta versión.</p>}
    </section>
  </div>;
}

function releaseLabel(item: CatalogVersion, current?: string) {
  return [item.version, item.version === current ? 'instalada' : '', item.preRelease ? 'preliminar' : '',
    !item.available ? 'no disponible' : !item.compatible ? 'API incompatible' : ''].filter(Boolean).join(' · ');
}

export default function CatalogView({ id, current, afterInstall }: { id: string; current?: string; afterInstall(): void }) {
  const busy = useStore(s => s.extBusy);
  const install = useStore(s => s.installExtensionById);
  const [versions, setVersions] = useState<CatalogVersion[] | null>(null);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<MarketplaceExtensionDetail | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const release = versions?.find(item => item.version === selected);
  const desktop = !!window.electronAPI?.ext?.versions;

  useEffect(() => {
    let active = true;
    setError('');
    setDetail(null);
    setVersions(null);
    setSelected('');
    const request = desktop ? window.electronAPI.ext.versions(id) : Promise.resolve([]);
    request.then(list => {
      if (!active) return;
      const stable = list.find(v => v.available && v.compatible && !v.preRelease);
      setSelected((stable ?? list[0])?.version ?? '');
      setVersions(list);
    }, err => { if (active) setError(cleanIpcError(err.message)); });
    return () => { active = false; };
  }, [id, attempt, desktop]);

  useEffect(() => {
    if (versions === null) return;
    let active = true;
    setDetail(null);
    setError('');
    getCatalogDetail(id, selected || undefined).then(data => {
      if (active) setDetail(data);
    }, err => { if (active) setError(cleanIpcError(err.message)); });
    return () => { active = false; };
  }, [versions, id, selected]);

  const matching = !!detail && (!selected || detail.version === selected);
  const same = current === selected;
  const canInstall = release?.compatible && release.available && matching && !same && desktop;
  return <div>
    {versions && versions.length > 0 && <section className="mb-4">
      <div className="flex flex-wrap gap-x-2 gap-y-2 items-center">
        <label className="inline-flex flex-wrap items-center gap-2 min-w-0 text-[12px] text-forge-text">
          Versión
          <select value={selected} disabled={busy} aria-label="Versión de Open VSX" onChange={e => setSelected(e.target.value)}
            className="text-xs rounded border border-forge-border bg-forge-input py-1.5 px-2 max-w-full focus-visible:outline-forge-accent">
            {versions.map(item => <option key={item.version} value={item.version}>{releaseLabel(item, current)}</option>)}
          </select>
        </label>
        <button className={primary} disabled={busy || !canInstall} onClick={async () => {
          if (!release || !canInstall) return;
          const result = await install(id, { version: selected, channel: release.preRelease ? 'preview' : 'stable' });
          if (!result) afterInstall();
        }}>
          {busy ? <Loader2 className="animate-spin" size={13}/> : <Download size={13}/>}
          {same ? 'Instalada' : 'Instalar ' + selected}
        </button>
      </div>
      {release && <div className="mt-2 text-[11px] text-forge-text-dim">
        <p>{release.targetPlatform} · API solicitada {release.engine ?? 'sin especificar'} · Forge {FORGE_VSCODE_API_VERSION}</p>
        {!release.available ? <p className="mt-1 text-forge-warning">El registro ha retirado esta versión.</p> :
          !release.compatible ? <p className="mt-1 text-forge-warning">No se encontró compatibilidad con la API de esta versión. Elige otra versión.</p> :
          release.preRelease && <p className="mt-1 text-forge-warning">Esta es una versión preliminar.</p>}
      </div>}
    </section>}
    {desktop && versions?.length === 0 && <p className="text-[12px] mb-4 text-forge-warning">No hay un paquete para la plataforma actual.</p>}
    {error ? <div className="text-[12px] text-forge-text-dim">
      <p role="alert" className="mb-2">{error}</p>
      <button className={action} onClick={() => retry(attempt + 1)}><RefreshCw size={12}/> Reintentar</button>
    </div> : matching ? <Documentation data={detail!}/> :
      <p role="status" className="flex gap-2 items-center text-[12px] text-forge-text-dim"><Loader2 size={14} className="animate-spin"/> Consultando Open VSX…</p>}
  </div>;
}
