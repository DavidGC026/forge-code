import { activityNames, verdicts } from '../../../electron/extensions/domain/runtime-evidence';
import type { HealthSnapshot } from '../../../electron/extensions/domain/extension-health';
import type { HealthRow } from '../../extensions/health';
import { describeActivationReason, formatDuration } from '../../extensions/hostStatus';

const labels = {
  restart: 'Reinicio tras un fallo', disabled: 'Se detuvieron los reinicios',
  'start-failed': 'Inicio fallido', isolated: 'Proceso individual detenido',
};
const time = (at: number) => new Date(at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'medium' });
const heading = 'mb-2 font-medium text-forge-text-strong';

function PackageHealth({ row }: { row: HealthRow }) {
  const { item, state, entry, missing, incomplete, pending, runtime } = row;
  const reason = describeActivationReason(runtime.reason);
  return <section className="grid gap-1.5 break-words">
    <h3 className="text-sm font-medium break-all text-forge-text-strong">{item.id} <span className="text-forge-text-dim font-normal">v{item.version}</span></h3>
    <p>{state}{reason && ' · ' + reason}{runtime.durationMs !== null && ' · ' + formatDuration(runtime.durationMs)}</p>
    {item.placement && <p className="text-forge-text-dim">{item.placement.reason}</p>}
    <h4 className="mt-2 font-medium text-forge-text-strong">Compatibilidad observada</h4>
    <p className={row.verdict === 'limited' ? 'text-forge-gold' : undefined}>{verdicts[row.verdict]}</p>
    {!!row.areas.length && <table className="w-full tabular-nums text-[11px]">
      <caption className="text-left text-forge-text-dim mb-1">
        Solicitudes a la extensión en el proceso actual. Una respuesta puede estar vacía.
      </caption>
      <thead><tr className="text-forge-text-dim">
        <th className="text-left font-normal">Área</th><th className="text-right font-normal">Respuestas</th>
        <th className="text-right font-normal">Fallos</th>
      </tr></thead>
      <tbody>{row.areas.map(a => <tr key={a.area} className="border-t border-forge-border/50">
        <td className="py-1">{activityNames[a.area]}</td><td className="text-right">{a.completed}</td>
        <td className={'text-right ' + (a.failed ? 'text-forge-gold' : '')}>{a.failed}</td>
      </tr>)}</tbody>
    </table>}
    {runtime.error && <p className="text-forge-danger break-words">{runtime.error.message}</p>}
    {!!entry?.timeouts && <p className="text-forge-gold">Solicitudes sin respuesta a tiempo · {entry.timeouts}</p>}
    <h4 className="mt-2 font-medium text-forge-text-strong">API sin implementar · {missing.length}</h4>
    {missing.length ? <ul className="divide-y divide-forge-border/60">
      {missing.map(({ api, calls }) => <li key={api} className="flex items-center gap-2 py-1">
        <code className="break-all text-forge-gold">vscode.{api}</code>
        <span className="ml-auto shrink-0 tabular-nums text-forge-text-dim">{calls} {calls === 1 ? 'llamada' : 'llamadas'}</span>
      </li>)}
      {!!entry?.omitted && <li>{entry.omitted} llamadas adicionales.</li>}
    </ul> : <p className="text-forge-text-dim">Sin llamadas registradas a API faltantes en esta sesión.</p>}
    <h4 className="mt-2 font-medium text-forge-text-strong">Contribuciones del manifiesto</h4>
    <p>Cargadas · {item.compatibility.supportedContributions.length}</p>
    <p className={pending.length ? 'text-forge-gold break-all' : ''}>Pendientes · {pending.join(', ') || '0'}</p>
    {incomplete.map(f => <p key={f.contribution} className="text-forge-gold">{f.contribution} · {f.loaded} de {f.declared} disponibles</p>)}
  </section>;
}

export function HealthDetails({ row, data }: { row?: HealthRow; data: HealthSnapshot }) {
  const incidents = data.incidents.filter(item => !row || !item.id || item.id === row.item.id).reverse();
  const logs = data.logs.filter(item => !row || (item.id === row.item.id && item.version === row.item.version)).reverse();
  return <div className="grid gap-4 min-w-0 content-start text-[12px]">
    {row && <PackageHealth row={row}/>}
    <section>
      <h3 className={heading}>Historial de fallos · {incidents.length}</h3>
      <p className="text-forge-text-dim text-[11px] leading-relaxed">Se conservan los últimos 32 incidentes del perfil. Un fallo del proceso compartido puede afectar a varias extensiones.</p>
      {data.persistenceFailed && <p className="text-forge-gold">No se pudo actualizar el historial en disco.</p>}
      <ul className="mt-1 divide-y divide-forge-border/70 max-h-36 overflow-y-auto sidebar-scroll">
        {incidents.map((event, i) => <li key={i} className="py-1.5 text-[11px]">
          <p className="break-all">{labels[event.kind]} · {event.id ? event.id + ' ' + event.version : 'Proceso compartido'}</p>
          <span className="text-forge-text-dim">{time(event.at)} · generación {event.generation}</span>
        </li>)}
      </ul>
    </section>
    <section>
      <h3 className={heading}>Registro de sesión · {logs.length}</h3>
      <p className="text-[11px] text-forge-text-dim">Solo en memoria. Se conservan hasta 200 mensajes. Los textos pueden contener datos del proyecto.</p>
      {!!data.dropped && !row && <p className="mt-1 text-forge-gold">Mensajes descartados por el proceso · {data.dropped}</p>}
      <ul className="mt-2 max-h-44 overflow-auto sidebar-scroll select-text text-[11px] break-words">
        {logs.map((log, i) => <li key={i} className="border-t border-forge-border/50 py-1.5">
          <div className="text-forge-text-dim">{time(log.at)} · {log.level}{!row && ' · ' + (log.id ?? 'Proceso compartido')}</div>
          <p className={log.level === 'error' ? 'text-forge-danger' : ''}>{log.message}</p>
        </li>)}
      </ul>
    </section>
  </div>;
}
