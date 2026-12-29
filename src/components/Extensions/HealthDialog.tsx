import { useEffect, useMemo, useState } from 'react';
import { Activity, Download, Search, Trash2 } from 'lucide-react';
import { useStore } from '../../store';
import { cleanIpcError } from '../../store/utils/ipcError';
import { useHealthDialog, healthRows } from '../../extensions/health';
import { matches } from '../../extensions/extensionSearch';
import { describeHostStatus, formatDuration } from '../../extensions/hostStatus';
import type { HealthSnapshot } from '../../../electron/extensions/domain/extension-health';
import HostResources from './HostResources';
import Modal from '../ui/Modal';
import { action, primary } from './ExtensionIcon';
import { HealthDetails } from './HealthDetails';

export default function HealthDialog() {
  const { open, id } = useHealthDialog();
  return open ? <Inspector initial={id}/> : null;
}

function Inspector({ initial }: { initial?: string }) {
  const [selected, select] = useState(initial);
  const [data, setData] = useState<HealthSnapshot>();
  const [query, search] = useState('');
  const [issues, showIssues] = useState(false);
  const [busy, running] = useState(false);
  const [confirm, ask] = useState(false);
  const [message, notify] = useState('');
  const host = useStore(s => s.extensionHostState);
  const report = useStore(s => s.extensionActivation);
  const inventory = useStore(s => s.installedExtensions);
  const api = window.electronAPI.ext.health;
  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const next = await api.snapshot();
        if (active) setData(current => current && current.revision >= next.revision ? current : next);
      } catch { if (active) notify('No se pudo cargar el diagnóstico.'); }
    };
    const listener = api.onChange(read);
    void read();
    return () => { active = false; listener.dispose(); };
  }, [api]);

  const rows = useMemo(() => data ? healthRows(inventory, report, data, !!host && host.status !== 'running') : [], [inventory, report, data, host?.status]);
  const row = rows.find(entry => entry.item.id === selected);
  const filtered = rows.filter(entry => (!issues || entry.attention) && matches(query, entry.item.id,
    entry.item.displayName, ...entry.pending, ...entry.missing.map(m => 'vscode.' + m.api)));
  const perform = async (clear: boolean) => {
    running(true);
    notify('');
    try {
      if (clear) {
        setData(await api.clear());
        notify('Se borraron el registro, los avisos de API y el historial. La activación actual se conserva.');
      } else if (await api.save(row?.item.id)) notify('Diagnóstico guardado.');
    } catch (error) { notify(cleanIpcError(error instanceof Error ? error.message : 'No se pudo completar la operación.')); }
    finally { running(false); ask(false); }
  };
  const footer = confirm ? <>
    <span className="mr-auto text-[11px]">¿Borrar el diagnóstico de todas las extensiones de este perfil?</span>
    <button className={action} disabled={busy} onClick={() => ask(false)}>Cancelar</button>
    <button className={primary} disabled={busy} onClick={() => void perform(true)}>Confirmar borrado</button>
  </> : <>
    <button className={action + ' mr-auto'} disabled={busy || !data} onClick={() => ask(true)}><Trash2 size={12}/> Borrar historial</button>
    <button className={primary} disabled={busy || !data} onClick={() => void perform(false)}>
      <Download size={13}/> {row ? 'Exportar extensión' : 'Exportar todo'}
    </button>
  </>;

  return <Modal title="Diagnóstico de extensiones" icon={<Activity size={16} className="text-forge-gold"/>}
    onClose={() => useHealthDialog.setState({ open: false })} closeDisabled={busy} footer={footer} widthClass="w-[854px]">
    {data && <>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-forge-text-dim">
        <span>API objetivo {data.apiVersion}</span><span>Proceso · {describeHostStatus(host).label}</span>
        <span>Activas · {rows.filter(r => r.state === 'Activa').length}</span>
        <span className="text-forge-gold">Con avisos · {rows.filter(r => r.attention).length}</span>
      </div>
      {host?.status === 'running' && <HostResources generation={host.generation}/>}
      <div className="grid sm:grid-cols-[minmax(240px,2fr)_minmax(0,3fr)] border-y border-forge-border">
        <div className="min-w-0 sm:border-r border-forge-border py-3 sm:pr-4 space-y-2">
          <label className="flex items-center gap-2 px-2 rounded bg-forge-input border border-forge-border focus-within:border-forge-accent">
            <Search size={12} className="text-forge-text-dim"/>
            <input className="flex-1 text-[12px] py-1.5 min-w-0 bg-transparent outline-none" value={query}
              maxLength={128} onChange={e => search(e.target.value)} aria-label="Filtrar diagnóstico" placeholder="Extensión o API"/>
          </label>
          <label className="flex items-center gap-2 text-[11px] text-forge-text-dim">
            <input className="accent-forge-accent" type="checkbox" checked={issues} onChange={e => showIssues(e.target.checked)}/>
            Solo con avisos
          </label>
          <button aria-pressed={!row} className="w-full text-left px-2 py-1.5 text-[12px] rounded hover:bg-white/5 aria-pressed:bg-white/10"
            onClick={() => select(undefined)}>Resumen del perfil · {rows.length}</button>
          <ul className="max-h-[34vh] overflow-y-auto sidebar-scroll space-y-0.5">
            {filtered.map(r => <li key={r.item.id}>
              <button className="block w-full px-2 py-1.5 rounded text-left hover:bg-white/5 aria-pressed:bg-white/10"
                onClick={() => select(r.item.id)} aria-pressed={r === row} aria-label={'Diagnóstico de ' + r.item.id}>
                <span className="block truncate text-[12px]" title={r.item.id}>{r.item.id}</span>
                <span className={'block text-[11px] ' + (r.attention ? 'text-forge-gold' : 'text-forge-text-dim')}>
                  {r.state}{r.runtime.durationMs !== null && ' · ' + formatDuration(r.runtime.durationMs)}
                  {r.missing.length ? ' · API faltantes ' + r.missing.length : r.attention && ' · Revisar'}
                </span>
              </button>
            </li>)}
            {!filtered.length && <li className="text-[11px] py-2 text-forge-text-dim">Sin extensiones para mostrar.</li>}
          </ul>
        </div>
        <div key={row?.item.id} className="sm:pl-4 pr-2 py-3 max-h-[49vh] overflow-y-auto sidebar-scroll min-w-0 select-text">
          <HealthDetails row={row} data={data}/>
        </div>
      </div>
      <p className="text-[11px] text-forge-text-dim">El JSON incluye identificadores, versiones, métricas y fallos. Excluye rutas, textos de registro, nombres de API dinámicos y ajustes.</p>
    </>}
    {message && <p role="status" className="text-[12px] text-forge-text">{message}</p>}
  </Modal>;
}
