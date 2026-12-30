import { useEffect, useState } from 'react';
import { CheckCircle2, CircleSlash, XCircle, ListChecks, Loader2, Play, RefreshCw, Square } from 'lucide-react';
import { useStore } from '../../store';
import { useSnapshot } from '../../extensions/useSnapshot';
import type { TaskRequest, TaskRun, TaskStatus } from '../../../electron/extensions/domain/tasks';

const statuses: Record<TaskStatus, string> = {
  starting: 'Iniciando', running: 'En curso', cancelled: 'Detenida', success: 'Terminada', failed: 'Falló',
};
const groups: Record<string, string> = {
  clean: 'Limpiar', build: 'Compilar', rebuild: 'Recompilar', test: 'Pruebas',
};

function Run({ item, stop }: { item: TaskRun; stop(): void }) {
  const busy = item.ended === undefined;
  const Icon = busy ? Loader2 : item.status === 'cancelled' ? CircleSlash
    : item.status === 'failed' ? XCircle : CheckCircle2;
  const color = busy ? 'text-forge-gold' : item.status === 'success' ? 'text-forge-success'
    : item.status === 'failed' ? 'text-forge-danger' : 'text-forge-text/65';

  return <li className="flex items-center gap-2 p-1.5 text-[11px]" title={item.source}>
    <Icon size={13} className={color + ' shrink-0 ' + (busy ? 'animate-spin' : '')} />
    <div className="min-w-0 flex-1">
      <div className="truncate text-forge-text-strong">{item.name}</div>
      <div className="text-forge-text/75">
        {statuses[item.status]}{item.code !== undefined ? ' · salida ' + item.code : ''}
        {!!item.problems && <> · <button className="text-forge-gold hover:underline"
          onClick={() => useStore.getState().setBottomTab('problems')}>
          {item.problems}{item.problems === 1 ? ' problema' : ' problemas'}
        </button></>}
      </div>
    </div>
    {busy && <button className="p-1.5 rounded hover:bg-forge-wash/5 text-forge-accent"
      title={'Detener ' + item.name} aria-label={'Detener ' + item.name} onClick={stop}><Square size={13} /></button>}
  </li>;
}

export default function ExtensionTasks() {
  const api = window.electronAPI.ext.tasks;
  const state = useSnapshot(api);
  const [pending, setPending] = useState<number>();
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const available = state?.available;
  useEffect(() => {
    if (available) void api.request({ action: 'refresh' }).catch(() => setError('No se pudieron consultar las tareas.'));
  }, [api, available, state?.generation]);
  if (!state || (!available && !state.runs.length)) return null;

  const request = async (query: TaskRequest) => {
    setError('');
    if (query.action === 'run') setPending(query.key);
    try {
      if (!await api.request(query)) setError('No se pudo completar la operación.');
    } catch { setError('Se perdió la conexión con el proveedor.'); }
    finally { if (query.action === 'run') setPending(undefined); }
  };
  const active = state.runs.filter(run => run.ended === undefined);
  const past = state.runs.filter(run => run.ended !== undefined);
  return <section aria-label="Tareas de proyecto y extensiones" className="mb-4 pb-2 border-b border-forge-border/70">
    <div className="flex items-center gap-1.5 h-7 text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold">
      <ListChecks size={14} />
      <h3 className="flex-1 truncate">Tareas</h3>
      <span className="tabular-nums">{state.tasks.length}</span>
      <button disabled={state.loading} title="Actualizar tareas" aria-label="Actualizar tareas"
        className="p-1 hover:text-forge-accent" onClick={() => void request({ action: 'refresh' })}>
        <RefreshCw className={state.loading ? 'animate-spin' : ''} size={12} />
      </button>
    </div>
    {(state.error || error) && <p role="alert" className="text-xs text-forge-gold py-1">{state.error || error}</p>}
    {!!state.runs.length && <ul aria-live="polite" className="rounded bg-forge-input/60 divide-y divide-forge-border/50 mb-1">
      {[...active, ...past.slice(0, expanded ? past.length : 1)].map(run =>
        <Run key={run.key} item={run} stop={() => void request({ action: 'stop', key: run.key })} />)}
    </ul>}
    {past.length > 1 && <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
      className="text-forge-text/70 text-[11px] px-1 mb-1 hover:text-forge-text-strong">
      {expanded ? 'Ocultar historial' : 'Historial (' + past.length + ')'}
    </button>}
    {state.tasks.map(task => <button key={task.key} disabled={state.loading || pending !== undefined}
      title={[task.detail, task.source, task.type].filter(Boolean).join('\n')} aria-label={'Ejecutar ' + task.name}
      className="w-full text-left flex items-center gap-2 px-1.5 py-1.5 rounded hover:bg-forge-wash/5 disabled:opacity-60"
      onClick={() => void request({ action: 'run', key: task.key })}>
      {pending === task.key ? <Loader2 size={13} className="animate-spin shrink-0 text-forge-gold" />
        : <Play size={13} className="shrink-0 text-forge-accent" />}
      <span className="min-w-0">
        <span className="block truncate text-[12px] text-forge-text-strong">{task.name}</span>
        <span className="block truncate text-[11px] text-forge-text/70">
          {[task.source, task.group && Object.prototype.hasOwnProperty.call(groups, task.group) && groups[task.group]].filter(Boolean).join(' · ')}
        </span>
      </span>
    </button>)}
    {!state.tasks.length && <p className="p-1 text-[11px] text-forge-text/70">
      {state.loading ? 'Buscando tareas…' : 'Sin tareas para esta carpeta'}
    </p>}
  </section>;
}
