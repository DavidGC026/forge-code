import { useEffect } from 'react';
import {
  ArrowDownToLine, ArrowUpFromLine, Bug, CircleDot, Pause, Play, Redo, RefreshCw, RotateCcw,
  Square, StepBack, TerminalSquare, Trash2, X,
} from 'lucide-react';
import { debugControl, debugRequest, startDebugging, toggleBreakpoint, useDebug } from '../../extensions/debug';
import { useStore } from '../../store';
import type { ActiveDebug, DebugGroup, DebugSummary } from '../../../electron/extensions/domain/debug';
import { debugLimits, type DebugStep } from '../../../electron/extensions/domain/debug-session';
import DebugVariables from './DebugVariables';

const tool = 'shrink-0 p-1 rounded text-forge-text/85 hover:text-forge-accent hover:bg-forge-wash/5 disabled:opacity-40';
const select = 'min-w-0 flex-1 border border-forge-border bg-forge-input py-1 px-1 rounded text-[11px] font-normal normal-case tracking-normal';
const header = 'flex items-center gap-1.5 h-7 text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold';
const sources = { project: 'Proyecto', extension: 'Extensión', provider: 'Proveedor', compound: 'Conjunto' };
const status = { starting: 'Iniciando', stopping: 'Finalizando', running: 'En curso', paused: 'En pausa' };
const reasons = new Map([
  ['step', 'Paso'], ['entry', 'Inicio'], ['exception', 'Excepción'], ['pause', 'Pausa'],
  ['breakpoint', 'Punto de interrupción'], ['function breakpoint', 'Punto en función'],
]);

/** An option cannot be indented with styles, and ordinary spaces collapse. */
const branch = ({ depth }: DebugSummary) => depth ? '\u00a0\u00a0'.repeat(depth - 1) + '↳ ' : '';

function Session({ session, group }: { session: ActiveDebug; group?: DebugGroup }) {
  const paused = session.phase === 'paused';
  const label = session.task
    ? (session.task.phase === 'before' ? 'Tarea previa · ' : 'Tarea posterior · ') + session.task.name
    : session.reason && reasons.get(session.reason) || status[session.phase];
  const button = (action: DebugStep, title: string, Icon: typeof Play) =>
    <button className={tool} aria-label={title} title={title} onClick={() => void debugControl({ action })}>
      <Icon size={14} className={action === 'stop' ? 'text-forge-danger' : action === 'continue' ? 'text-forge-success' : ''} />
    </button>;
  return <div>
    <p className="truncate text-xs text-forge-text-strong" title={session.owner}>{session.name}</p>
    {group && <p className="truncate text-[11px] text-forge-text/75" title={group.name}>Conjunto · {group.name}</p>}
    <p className={'truncate text-[11px] ' + (paused ? 'text-forge-gold' : 'text-forge-text/75')} title={label}>{label}</p>
    <div role="toolbar" aria-label="Controles de depuración" className="flex items-center flex-wrap gap-0.5 my-1 rounded bg-forge-input/80 p-0.5">
      {paused && <>
        {button('continue', 'Continuar (F5)', Play)}
        {button('next', 'Avanzar (F10)', Redo)}
        {button('stepIn', 'Entrar (F11)', ArrowDownToLine)}
        {button('stepOut', 'Salir de la función (Mayús+F11)', ArrowUpFromLine)}
        {session.canStepBack && button('stepBack', 'Retroceder', StepBack)}
      </>}
      {session.phase === 'running' && button('pause', 'Pausar', Pause)}
      {session.canRestart && session.phase !== 'stopping' && button('restart', 'Reiniciar', RotateCcw)}
      {(session.task || session.phase !== 'stopping') && button('stop', group?.stopAll ? 'Detener el conjunto (Mayús+F5)' : 'Detener (Mayús+F5)', Square)}
      <button className={tool} onClick={() => useStore.getState().setBottomTab('debug')}
        aria-label="Abrir consola de depuración" title="Abrir consola de depuración"><TerminalSquare size={14} /></button>
    </div>
    {paused && <>
      <div className={header}>
        <h4>Pila</h4>
        {session.threads.length > 1 && <select className={select} value={session.thread} aria-label="Hilo activo"
          onChange={e => void debugControl({ action: 'thread', id: Number(e.target.value) })}>
          {session.threads.map(thread => <option value={thread.id} key={thread.id}>{thread.name}</option>)}
        </select>}
      </div>
      {session.frames.map(frame => <button key={frame.id} title={frame.name} aria-pressed={session.frame === frame.id}
        className={'flex w-full items-center gap-1 px-1.5 py-1 rounded text-[11px] ' +
          (session.frame === frame.id ? 'bg-forge-gold/10 text-forge-gold' : 'hover:bg-forge-wash/5')}
        onClick={() => void debugControl({ action: 'frame', id: frame.id })}>
        <span className="truncate">{frame.name}</span>
        <span className="ml-auto truncate text-forge-text/75">{frame.source}{frame.source && ':' + frame.line}</span>
      </button>)}
      {!!session.scopes.length && <>
        <h4 className={header}>Variables</h4>
        <DebugVariables key={session.key + '-' + session.sequence} scopes={session.scopes} />
      </>}
    </>}
  </div>;
}

export default function ExtensionDebug() {
  const { view, choice, error, pending } = useDebug();
  const { available, session, sessions, loading, points, choices, preparing } = view;
  const start = session ? 'Iniciar otra sesión' : 'Iniciar depuración (F5)';
  const full = sessions.length >= debugLimits.sessions;
  useEffect(() => {
    if (available && !useDebug.getState().view.loading) void debugRequest({ action: 'refresh' });
  }, [available]);
  if (!available) return null;
  return <section aria-label="Depuración" className="pb-2 mb-3 border-b border-forge-border/70">
    <div className={header}>
      <Bug size={14} /><h3 className="flex-1">Depurar</h3>
      <button className={tool} title="Actualizar configuraciones" aria-label="Actualizar configuraciones"
        disabled={loading || pending} onClick={() => void debugRequest({ action: 'refresh' })}>
        <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
      </button>
    </div>
    <div className="flex items-center gap-1">
      <button disabled={loading || pending || !choice || full} aria-label={start} title={start}
        onClick={() => void startDebugging()} className={tool}><Play className="text-forge-success" size={15} /></button>
      <select className={select} title={choice?.members?.join(' + ') ?? choice?.owner} aria-label="Configuración de depuración"
        disabled={loading || pending || !choices.length} value={choice?.key ?? ''}
        onChange={e => useDebug.setState({ choice: choices.find(row => row.key === Number(e.target.value)), error: undefined })}>
        {!choices.length && <option value="">{loading ? 'Buscando…' : 'Sin configuraciones'}</option>}
        {choices.map(item => <option key={item.key} value={item.key}>{item.name} · {sources[item.from]}</option>)}
      </select>
    </div>
    {preparing ? <div className="flex items-center gap-1 mt-1 text-[11px] text-forge-text/75">
      <span className="flex-1 truncate" title={preparing.name}>Tarea previa · {preparing.task}</span>
      <button className={tool} title="Cancelar el inicio (Mayús+F5)" aria-label="Cancelar el inicio"
        onClick={() => void debugRequest({ action: 'cancel', key: preparing.key })}>
        <Square size={12} className="text-forge-danger" />
      </button>
    </div> : (!session || pending || full) && <p className="text-[11px] mt-1 text-forge-text/70">
      {full ? 'Detén una sesión para iniciar otra.' : pending ? 'Iniciando depuración…' : 'Pulsa F9 para marcar una línea.'}
    </p>}
    {session && <div className="mt-2">
      {sessions.length > 1 && <label className="flex flex-col gap-1 mb-2">
        <span className="text-[11px] text-forge-text/75">Sesión activa · {sessions.length}</span>
        <select className={select} aria-label="Sesión activa" title={session.owner} value={session.key}
          onChange={e => void debugRequest({ action: 'select', session: Number(e.target.value) })}>
          {sessions.map(row => <option key={row.key} value={row.key}>
            {branch(row)}{row.name} · #{row.key} · {status[row.phase]}
          </option>)}
        </select>
      </label>}
      <Session key={session.key} session={session} group={sessions.find(row => row.key === session.key)?.group} />
    </div>}
    {(error || view.error) && <p role="alert" className="text-forge-gold text-[11px] py-1">{view.error || error}</p>}
    {!!points.length && <>
      <div className={header}>
        <h4 className="flex-1 truncate">Puntos de interrupción</h4>
        <span>{points.length}</span>
        <button className={tool} title="Quitar todos los puntos" aria-label="Quitar todos los puntos"
          onClick={() => void debugRequest({ action: 'removeAll' })}><Trash2 size={12} /></button>
      </div>
      {points.map(point => <div key={point.path + '/' + point.line} className="flex items-center gap-1.5 text-[11px]">
        <CircleDot size={11} className={point.verified === false ? 'text-forge-text-dim/90' : 'text-forge-ember'} />
        <button className="flex-1 min-w-0 truncate text-left hover:underline" title={point.path}
          onClick={() => void useStore.getState().openFilePath(point.path, { line: point.line, column: 1, endColumn: 1 })}>
          {point.path.split(/[\\/]/).pop()}:{point.line}
        </button>
        <button className={tool} title="Quitar punto" aria-label={'Quitar punto de la línea ' + point.line}
          onClick={() => void toggleBreakpoint(point.path, point.line)}><X size={12} /></button>
      </div>)}
    </>}
  </section>;
}
