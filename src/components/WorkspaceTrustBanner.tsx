import { useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useStore } from '../store';

export default function WorkspaceTrustBanner() {
  const status = useStore(s => s.workspaceTrust);
  const error = useStore(s => s.workspaceTrustError);
  const setTrusted = useStore(s => s.setWorkspaceTrusted);
  const [busy, setBusy] = useState(false);
  if (!status.workspace) return null;

  const trusted = status.state === 'trusted';
  const change = async () => {
    setBusy(true);
    try { await setTrusted(!trusted); }
    finally { setBusy(false); }
  };
  if (trusted) return (
    <div className="mt-2 text-[11px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-forge-text-dim">
        <ShieldCheck size={13} className="text-forge-success/80" />
        <span>{status.remote ? 'SSH de confianza · esta sesión' : 'Carpeta de confianza'}</span>
        <button onClick={() => void change()} disabled={busy}
          className="ml-auto text-forge-text hover:underline disabled:opacity-50">
          {busy ? 'Aplicando…' : 'Retirar confianza'}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-forge-danger">{error}</p>}
    </div>
  );
  return (
    <div className="mt-2 rounded border border-forge-warning/25 bg-forge-warning/10 px-2 py-1.5">
      <div className="flex items-center gap-1.5 text-[11px] text-forge-warning/90">
        <ShieldAlert size={12} className="flex-shrink-0" />
        <span className="font-semibold uppercase tracking-[0.13em]">Modo restringido</span>
      </div>
      <p className="mt-1 text-[11px] leading-snug text-forge-text/80">
        {status.remote
          ? 'Solo se activan extensiones compatibles con el modo restringido. Ejecutar código en el servidor requiere un permiso adicional.'
          : 'Solo se activan las extensiones compatibles con carpetas sin verificar.'}
      </p>
      {status.canGrant && (
        <button onClick={() => void change()} disabled={busy}
          className="mt-1.5 w-full rounded bg-forge-input px-2 py-1 text-[11px] text-forge-text border border-forge-border/70 hover:border-forge-accent/60 hover:text-forge-accent transition-colors disabled:opacity-50">
          {busy ? 'Aplicando…' : status.remote ? 'Confiar durante esta sesión' : 'Confiar en esta carpeta'}
        </button>
      )}
      {error && <p role="alert" className="mt-1.5 text-[11px] leading-snug text-forge-danger">{error}</p>}
    </div>
  );
}
