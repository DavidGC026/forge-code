import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Eye, EyeOff, RefreshCw } from 'lucide-react';
import type { Recommendations as List } from '../../../electron/extensions/domain/recommendations';
import { useStore } from '../../store';
import { matches, packageCard } from '../../extensions/extensionSearch';
import { cleanIpcError } from '../../store/utils/ipcError';
import { tool } from './ExtensionIcon';

const key = 'forge.extensionRecommendations.hidden';

function hiddenIds(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(ids)) return ids.filter(id => typeof id === 'string' && id.length <= 200).slice(0, 500);
  } catch { /* unreadable preferences */ }
  return [];
}

function ProjectList({ workspace, query }: { workspace: string; query: string }) {
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<List>();
  const [hidden, setHidden] = useState(hiddenIds);
  const [showHidden, includeHidden] = useState(false);
  const installed = useStore(s => s.installedExtensions);
  const open = useStore(s => s.openExtensionDetail);
  useEffect(() => {
    let current = true;
    setData(undefined);
    void window.electronAPI.ext.recommendations(workspace)
      .then(result => { if (current) setData(result); })
      .catch(err => { if (current) setData({ items: [], warnings: [cleanIpcError(err.message)] }); });
    return () => { current = false; };
  }, [workspace, revision]);

  const toggle = (id: string) => {
    const next = hidden.includes(id) ? hidden.filter(other => other !== id) : [id, ...hidden].slice(0, 500);
    setHidden(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* keep this session */ }
  };
  const count = data?.items.filter(item => hidden.includes(item.id)).length ?? 0;
  const selected = data?.items.filter(item => (showHidden || !hidden.includes(item.id)) && matches(query, item.id, ...item.reasons));
  return <section aria-label="Recomendaciones del proyecto">
    <div className="flex items-start gap-1 my-2">
      <p className="leading-relaxed">La lista es local. Al abrir una ficha pendiente, Forge consulta su identificador en Open VSX.</p>
      <button aria-label="Volver a leer recomendaciones" title="Volver a leer recomendaciones" disabled={!data} className={tool}
        onClick={() => refresh(value => value + 1)}><RefreshCw size={13} className={data ? '' : 'animate-spin'}/></button>
    </div>
    {data?.warnings.map((warning, i) => <p key={i} className="my-2 text-forge-gold break-words">{warning}</p>)}
    {count > 0 && <label className="flex gap-1.5 items-center my-2">
      <input checked={showHidden} onChange={e => includeHidden(e.target.checked)} className="accent-forge-accent" type="checkbox"/>
      Mostrar ocultas ({count})
    </label>}
    {!data ? <p role="status">Leyendo el proyecto…</p> : !selected?.length
      ? <p className="my-3">{query ? 'Sin coincidencias.' : 'No hay recomendaciones visibles para esta carpeta.'}</p>
      : <ul className="divide-y divide-forge-border">
        {selected.map(({ id, reasons }) => {
          const local = installed.find(item => item.id.toLowerCase() === id);
          const label = (local ? 'Abrir instalada ' : 'Consultar en Open VSX ') + id;
          const ignored = hidden.includes(id);
          const change = (ignored ? 'Mostrar ' : 'Ocultar ') + id;
          return <li key={id} className="flex items-start gap-1 py-2">
            <button aria-label={label} title={label} onClick={() => open(local ?? packageCard(id))}
              className="flex-1 min-w-0 text-left rounded focus-visible:outline-forge-accent group">
              <span className="block font-mono break-all text-forge-text-strong group-hover:underline">{id}</span>
              <span className="block my-1 break-words">{reasons.join(' · ')}</span>
              {local ? <span className="inline-flex gap-1 items-center text-forge-success"><Check size={12}/> Instalada · {local.version}</span>
                : <span className="inline-flex items-center gap-1 text-forge-accent">Ver en Open VSX <ArrowUpRight size={12}/></span>}
            </button>
            <button className={tool} aria-label={change} title={change + ' en este perfil'} onClick={() => toggle(id)}>
              {ignored ? <Eye size={13}/> : <EyeOff size={13}/>}
            </button>
          </li>;
        })}
      </ul>}
  </section>;
}

export default function Recommendations({ query }: { query: string }) {
  const trust = useStore(s => s.workspaceTrust);
  const workspace = useStore(s => s.workspacePath);
  return <div className="px-3 py-1 text-[11px] text-forge-text-dim">
    {!workspace || trust.workspace !== workspace ? 'Abre una carpeta para ver sus recomendaciones.'
      : trust.remote ? 'Las recomendaciones están disponibles para carpetas locales.'
      : trust.state !== 'trusted' ? 'Las recomendaciones se leen cuando la carpeta es de confianza.'
      : !window.electronAPI?.ext?.recommendations ? 'Abre Forge en el escritorio para consultar las recomendaciones.'
      : <ProjectList key={workspace} workspace={workspace} query={query}/>}
  </div>;
}
