import { CheckCircle2, Clock, Loader2, Pause, Play, RefreshCw } from 'lucide-react';
import type { UpdateMode, UpdateSnapshot } from '../../../electron/extensions/domain/extension-updates';
import type { UpdateChannel } from '../../../electron/extensions/domain/catalog';
import { useStore } from '../../store';
import { action } from './ExtensionIcon';

const control = 'w-full rounded bg-forge-input text-forge-text border border-forge-border text-[12px] py-1.5 px-1.5 focus-visible:outline-forge-accent';

function result(status: UpdateSnapshot) {
  if (status.checking) return 'Consultando Open VSX…';
  if (!status.checkedAt) return 'Se consultan solo los paquetes instalados desde Open VSX.';
  if (status.checkedCount === 0) return status.problems.length
    ? 'No fue posible comprobar las versiones.' : 'No hay extensiones de Open VSX que comprobar.';
  const time = new Date(status.checkedAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  const prefix = status.available.length ? 'Disponibles · ' + status.available.length : 'Sin versiones más recientes';
  return prefix + ' · ' + time;
}

export function UpdateOptions() {
  const status = useStore(s => s.updateStatus);
  const safe = useStore(s => s.safeMode.active);
  const change = useStore(s => s.changeUpdates);
  const busy = useStore(s => s.extBusy);
  const configure = (mode: UpdateMode, paused: boolean) => void change({ action: 'settings', mode, paused });
  return <section aria-label="Preferencias de actualización" className="p-3 grid gap-2 text-[11px] text-forge-text-dim">
    <label className="grid gap-1.5">Al iniciar Forge
      <select className={control} aria-label="Actualizaciones de extensiones" value={status.mode}
        onChange={e => configure(e.target.value as UpdateMode, false)}>
        <option value="manual">Comprobar manualmente</option>
        <option value="notify">Avisar si hay versiones nuevas</option>
        <option value="automatic">Descargar para el reinicio</option>
      </select>
    </label>
    {status.mode === 'automatic' && <p>Solo se preparan versiones firmadas. Se aplican al próximo inicio fuera del modo seguro.</p>}
    {status.mode !== 'manual' && <button className={action} onClick={() => configure(status.mode, !status.paused)}>
      {status.paused ? <Play size={12}/> : <Pause size={12}/>}
      {status.paused ? 'Reanudar al iniciar' : 'Pausar y descartar descargas'}
    </button>}
    {safe && status.mode !== 'manual' && <p className="text-forge-gold">El modo seguro suspende las actualizaciones automáticas.</p>}
    <button className={action} disabled={busy || status.checking} onClick={() => void change({ action: 'check' })}>
      {status.checking ? <Loader2 size={12} className="animate-spin"/> : <RefreshCw size={12}/>} Comprobar ahora
    </button>
    <p role="status">{result(status)}</p>
    {status.applied.map(item => <p className="flex items-center gap-1.5 text-forge-success break-all" key={item.id}>
      <CheckCircle2 size={12} className="shrink-0"/>{item.id} · {item.latestVersion}
    </p>)}
    {status.problems.length > 0 && <details className="text-forge-gold">
      <summary className="cursor-pointer">Avisos · {status.problems.length}</summary>
      {status.problems.map((item, i) => <p className="mt-1.5 break-words" key={i}>
        <span className="font-mono break-all">{item.id}</span> · {item.message}
      </p>)}
    </details>}
  </section>;
}

export function PackageUpdates({ id }: { id: string }) {
  const policy = useStore(s => s.updateStatus.policies[id]);
  const staged = useStore(s => s.updateStatus.staged.find(item => item.id === id));
  const change = useStore(s => s.changeUpdates);
  const busy = useStore(s => s.extBusy);
  if (!policy) return null;
  return <div className="mt-3">
    <div className="flex flex-wrap gap-x-4 gap-y-2 items-center text-[11px] text-forge-text-dim">
      <label className="inline-flex flex-wrap items-center gap-2">
        Canal
        <select aria-label="Canal de actualización" disabled={busy} value={policy.channel} className={control + ' !w-auto max-w-full'}
          onChange={e => void change({ action: 'policy', id, paused: policy.paused, channel: e.target.value as UpdateChannel })}>
          <option value="stable">Estable</option>
          <option value="preview">Incluir preliminares</option>
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" className="accent-forge-accent" checked={policy.paused} disabled={busy}
          onChange={e => void change({ action: 'policy', id, channel: policy.channel, paused: e.target.checked })}/>
        Pausar la actualización automática de esta extensión
      </label>
    </div>
    {staged && <p className="mt-2 flex items-center gap-1.5 text-[11px] text-forge-success">
      <Clock size={12}/> Versión {staged.latestVersion} preparada para el próximo inicio.
    </p>}
  </div>;
}
