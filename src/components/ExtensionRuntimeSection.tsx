import { Activity, CheckCircle2, Ban, AlertTriangle } from 'lucide-react';
import { SshPermission } from './Extensions/SshPermission';
import { showHealth } from '../extensions/health';
import { useStore } from '../store';
import {
  describeActivationReason,
  formatDuration,
  summarizeExtensionRuntime,
} from '../extensions/hostStatus';

/**
 * What the Extension Host has actually done with this extension: whether it
 * activated, what woke it up, how long it took, and why it failed if it did.
 *
 * This is the section that lets the detail view stop speaking in futures.
 * It only claims what main measured — an extension that has never been
 * triggered says exactly that, rather than being painted as broken or as
 * fine.
 */
export default function ExtensionRuntimeSection({ extensionId }: { extensionId: string }) {
  const installed = useStore(s => s.installedExtensions.find(item => item.id === extensionId));
  const placement = installed?.placement;
  const destinations = { node: 'Node local', web: 'Web Worker', ssh: 'Node por SSH', blocked: 'Sin ejecución', declarative: 'Declarativa' };
  const report = useStore((s) => s.extensionActivation);
  const hostState = useStore((s) => s.extensionHostState);
  const safeMode = useStore((s) => s.safeMode);

  // Outside Electron there is no host, and no honest thing to report.
  if (!hostState) return null;

  const runtime = summarizeExtensionRuntime(report, extensionId);
  const reason = describeActivationReason(runtime.reason);

  return (
    <div className="mb-5">
      <div className="text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold mb-1">
        Entorno de ejecución
      </div>

      {placement && <div className="mt-1 mb-2 text-xs text-forge-text">
        <div className="flex items-center gap-2">
          <span>{destinations[placement.target]}</span>
          {placement.limited && <span className="text-forge-gold">Limitado</span>}
        </div>
        <p className="mt-1 text-[11px] leading-snug text-forge-text-dim">{placement.reason}</p>
        {placement.entry && <p title={placement.entry} className="mt-1 truncate font-mono text-[11px] text-forge-text-dim">{placement.entry}</p>}
      </div>}
      {installed && placement?.ssh && <SshPermission key={installed.id} extension={installed} />}
      {placement?.target === 'blocked' || placement?.target === 'declarative' ? null : safeMode.active ? (
        <div className="flex items-start gap-1.5 py-1 text-[12px] text-forge-warning/80">
          <Ban size={12} className="mt-0.5 flex-shrink-0" />
          <span>Ejecución bloqueada por el modo seguro.</span>
        </div>
      ) : hostState.status === 'disabled' ? (
        <p className="text-[12px] text-forge-gold">Proceso detenido tras varios fallos. Revisa las extensiones en modo seguro.</p>
      ) : runtime.state === 'active' ? (
        <div className="flex items-start gap-1.5 py-1 text-[12px] text-forge-text-strong">
          <CheckCircle2 size={12} className="mt-0.5 flex-shrink-0 text-forge-success/80" />
          <span>
            Activa{reason ? `, ${reason}` : ''}
            {runtime.durationMs !== null && (
              <span className="text-forge-text-dim/75">
                {' · '}
                {formatDuration(runtime.durationMs)}
              </span>
            )}
          </span>
        </div>
      ) : runtime.state === 'failed' ? (
        <div className="py-1">
          <div className="flex items-start gap-1.5 text-[12px] text-forge-danger/90">
            <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" />
            <span>Falló al activarse{reason ? ` ${reason}` : ''}.</span>
          </div>
          {runtime.error && (
            <p className="mt-1 ml-[18px] text-[11px] leading-snug text-forge-text/60 break-words">
              {runtime.error.message}
            </p>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-1.5 py-1 text-[12px] text-forge-text/60">
          <Activity size={12} className="mt-0.5 flex-shrink-0 text-forge-text-dim/75" />
          <span>
            En espera de un evento de activación.
          </span>
        </div>
      )}
      {window.electronAPI?.ext?.health && <button onClick={() => showHealth(extensionId)}
        className="mt-2 text-[12px] text-forge-accent hover:underline">Diagnóstico y registros</button>}
    </div>
  );
}
