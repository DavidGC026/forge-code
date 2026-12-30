import { useEffect, useState } from 'react';
import {
  CheckCircle2, ChevronDown, ChevronRight, Circle, CircleSlash, Eraser, FileCode2, FlaskConical,
  Loader2, Play, Radio, RefreshCw, Repeat2, Settings2, SkipForward, Square, XCircle,
} from 'lucide-react';
import type { Controller, TestAction, TestNode, TestState } from '../../../electron/extensions/domain/testing';
import { useSnapshot } from '../../extensions/useSnapshot';
import TestCoverage from './TestCoverage';
import { useStore } from '../../store';

const actionStyle = 'p-1 rounded text-forge-text/80 hover:text-forge-accent hover:bg-forge-wash/5 disabled:opacity-40 shrink-0';
const states: Record<TestState, [string, typeof Circle, string]> = {
  idle: ['Sin ejecutar', Circle, 'text-forge-text-dim/90'],
  queued: ['En cola', Loader2, 'text-forge-gold'],
  running: ['En curso', Loader2, 'text-forge-gold animate-spin'],
  skipped: ['Omitida', SkipForward, 'text-forge-text/70'],
  cancelled: ['Cancelada', CircleSlash, 'text-forge-text/70'],
  errored: ['Error', XCircle, 'text-forge-danger'],
  failed: ['Falló', XCircle, 'text-forge-danger'],
  passed: ['Aprobada', CheckCircle2, 'text-forge-success'],
};
function Failure({ item }: { item: TestNode }) {
  return <div className="pl-6 text-[11px] break-words whitespace-pre-wrap">
    {item.error && <div className="text-forge-danger">{item.error}</div>}
    {item.messages.map((msg, i) => <div className="mb-1.5" key={i}>
      <p className="text-forge-danger">{msg.text}</p>
      {msg.expected !== undefined && <p>Esperado <code className="text-forge-success">{msg.expected}</code></p>}
      {msg.actual !== undefined && <p>Recibido <code className="text-forge-danger">{msg.actual}</code></p>}
    </div>)}
  </div>;
}

function TestSuite({ view }: { view: Controller }) {
  const [selected, select] = useState(0);
  const [open, expand] = useState<Record<number, boolean>>({});
  const [error, setError] = useState('');
  const profile = view.profiles.find(item => item.key === (view.watching ?? selected)) ?? view.profiles.find(item => item.preferred) ?? view.profiles[0];
  const loading = view.busy || view.running;
  const api = window.electronAPI.ext.tests;
  const key = view.key;
  useEffect(() => {
    if (!view.resolved) void api.request({ controller: key, action: 'refresh' }).catch(() => setError('No se pudieron leer las pruebas.'));
  }, [api, key, view.resolved]);

  async function request(query: TestAction) {
    setError('');
    try {
      const response = await api.request({ controller: key, ...query });
      if (response === false) setError(query.action === 'open' ? 'No se puede abrir este archivo.' : 'La acción ya no está disponible.');
      else if (typeof response === 'object') {
        await useStore.getState().openFilePath(response.path, {
          line: response.startLine + 1, column: response.startCharacter + 1,
          endLine: response.endLine + 1, endColumn: response.endCharacter + 1,
        });
      }
    } catch { setError('Se perdió la conexión con las pruebas.'); }
  }

  const continuous = (item?: TestNode) => profile?.continuous && !loading &&
    (!item || !profile.tag || item.tags.includes(profile.tag)) && (
      <button title="Ejecutar de forma continua" aria-label={'Ejecutar de forma continua · ' + (item?.label ?? view.label)}
        className={actionStyle} onClick={() => void request({ action: 'run', item: item?.key, profile: profile.key, continuous: true })}>
        <Repeat2 size={13} />
      </button>
    );
  const groups = new Map<number, TestNode[]>();
  for (const item of view.items) {
    const parent = item.parent ?? 0;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent)!.push(item);
  }
  const row = (item: TestNode, level: number): JSX.Element => {
    const [name, Status, color] = states[item.state];
    const children = groups.get(item.key);
    const branch = !!children || item.expandable;
    const expanded = open[item.key] ?? !!children;
    const Arrow = expanded ? ChevronDown : ChevronRight;
    const toggle = () => {
      expand(previous => ({ ...previous, [item.key]: !expanded }));
      if (!expanded && !children && item.expandable) void request({ action: 'resolve', item: item.key });
    };
    return <li key={item.key}>
      <div className="flex items-center gap-1 py-0.5 hover:bg-forge-wash/5 rounded" style={{ paddingLeft: Math.min(level, 6) * 10 }}>
        {branch && <button onClick={toggle} aria-expanded={expanded} aria-label={(expanded ? 'Contraer ' : 'Expandir ') + item.label}
          className="shrink-0" disabled={!children && loading}><Arrow size={13} /></button>}
        <span title={name} aria-label={name} className={'shrink-0 ' + color}>
          {item.busy ? <Loader2 size={13} className="animate-spin" /> : <Status size={13} />}
        </span>
        <button title={item.detail || item.label} disabled={!item.source && !branch}
          onClick={() => item.source ? void request({ action: 'open', item: item.key }) : toggle()}
          className="min-w-0 flex-1 text-left truncate text-[12px] text-forge-text-strong enabled:hover:underline">{item.label}</button>
        {item.duration !== undefined && <span className="text-forge-text/65 text-[10px]">{Math.round(item.duration)} ms</span>}
        {continuous(item)}
        {profile && (!profile.tag || item.tags.includes(profile.tag)) &&
          <button disabled={loading} title={'Probar ' + item.label} aria-label={'Probar ' + item.label}
            className={actionStyle} onClick={() => void request({ action: 'run', item: item.key, profile: profile.key })}>
            <Play size={12} />
          </button>}
      </div>
      <Failure item={item} />
      {expanded && children && <ul>{children.map(child => row(child, level + 1))}</ul>}
    </li>;
  };
  const passed = view.items.filter(item => item.state === 'passed').length;
  const failed = view.items.filter(item => item.state === 'failed' || item.state === 'errored').length;
  const finished = view.items.filter(item => !['idle', 'queued', 'running'].includes(item.state)).length;
  return <div className="mb-3">
    <div className="flex items-center min-w-0 gap-1 h-7">
      <span className="flex-1 truncate text-[12px] text-forge-text-strong" title={view.owner}>{view.label}</span>
      {loading ? <button className={actionStyle} aria-label={'Detener pruebas de ' + view.label}
        title="Detener pruebas" onClick={() => void request({ action: 'cancel' })}><Square size={13} /></button> : <>
        {view.refresh && <button className={actionStyle} title="Actualizar pruebas" aria-label="Actualizar pruebas"
          onClick={() => void request({ action: 'refresh' })}><RefreshCw size={12} /></button>}
        {!!(finished || view.output || view.coverage?.length) && <button title="Limpiar resultados" aria-label="Limpiar resultados" className={actionStyle}
          onClick={() => void request({ action: 'clear' })}><Eraser size={12} /></button>}
        {continuous()}
        {profile && <button className={actionStyle + ' text-forge-accent'} title="Ejecutar pruebas"
          aria-label={'Ejecutar pruebas de ' + view.label} onClick={() => void request({ action: 'run', profile: profile.key })}>
          <Play size={13} />
        </button>}
      </>}
    </div>
    {profile && (view.profiles.length > 1 || profile.configure) && <div className="flex items-center mb-1 gap-1">
      <select aria-label={'Perfil de ' + view.label} disabled={loading} value={profile.key} onChange={e => select(Number(e.target.value))}
        className="w-full min-w-0 rounded border border-forge-border p-1 text-[11px] bg-forge-input">
        {view.profiles.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
      </select>
      {profile.configure && <button title="Configurar perfil" disabled={loading} className={actionStyle}
        onClick={() => void request({ action: 'configure', profile: profile.key })}><Settings2 size={13} /></button>}
    </div>}
    {view.watching && <p role="status" className="flex items-center gap-1.5 text-[11px] py-1 text-forge-gold">
      <Radio size={13} /> Ejecución continua activa
    </p>}
    {!!finished && <p className="text-[11px] py-1 text-forge-text/80" aria-live="polite">
      {passed} de {finished} aprobadas{failed ? ' · ' + failed + ' con fallo' : ''}
    </p>}
    {(error || view.error) && <p role="alert" className="text-xs text-forge-gold">{view.error || error}</p>}
    <ul>{groups.get(0)?.map(item => row(item, 0))}</ul>
    {!view.items.length && <p className="text-[11px] text-forge-text/65">{loading ? 'Buscando…' : 'Sin pruebas en esta carpeta'}</p>}
    {view.truncated && <p className="text-[11px] text-forge-gold">Se alcanzó el límite de resultados visibles.</p>}
    {!!view.coverage?.length && <TestCoverage controller={key} files={view.coverage} />}
    {view.coverageTruncated && <p className="text-forge-gold text-[11px]">El porcentaje solo incluye los archivos visibles.</p>}
    {view.output && <details className="mt-1 text-[11px] text-forge-text/80">
      <summary className="cursor-pointer"><FileCode2 size={12} className="inline" /> Salida de pruebas</summary>
      <pre className="mt-1.5 max-h-40 overflow-auto bg-forge-input p-2 whitespace-pre-wrap break-all">{view.output}</pre>
    </details>}
  </div>;
}

export default function ExtensionTests() {
  const state = useSnapshot(window.electronAPI.ext.tests);
  if (!state?.controllers.length) return null;
  return <section className="border-b border-forge-border/70 mb-3" aria-label="Pruebas">
    <h3 className="flex gap-1.5 items-center text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold h-7">
      <FlaskConical size={14} /> Pruebas
    </h3>
    {state.controllers.map(view => <TestSuite key={view.key} view={view} />)}
  </section>;
}
