import { useState } from 'react';
import { UserRound } from 'lucide-react';
import type { AuthProviderView, ManageAuth } from '../../../electron/extensions/domain/authentication';
import { useSnapshot } from '../../extensions/useSnapshot';

function Account({ provider }: { provider: AuthProviderView }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const manage = async (action: ManageAuth['action']) => {
    setBusy(true);
    setStatus('');
    const ok = await window.electronAPI.ext.auth.request({ action, key: provider.key }).catch(() => false);
    setBusy(false);
    setStatus(!ok ? 'Sin cambios' : action === 'forget' ? 'Permisos retirados' : 'Sesión cerrada');
  };
  const button = 'rounded hover:bg-forge-wash/5 focus-visible:outline px-1 py-0.5 disabled:opacity-60';
  return <div className="my-1 px-2 text-[11px]" aria-label={provider.label}>
    <div className="flex items-center gap-1 px-1">
      <UserRound size={13} className="text-forge-gold shrink-0" />
      <span className="truncate text-[12px] text-forge-text-strong">{provider.label}</span>
    </div>
    <p className="truncate text-forge-text-dim px-1" title={provider.owner}>{provider.owner}</p>
    <div className="flex flex-wrap gap-1 mt-1 text-forge-text">
      <button className={button} disabled={busy} onClick={() => void manage('forget')}
        title="Volver a solicitar el permiso de cada extensión">Olvidar permisos</button>
      <button className={button} disabled={busy} onClick={() => void manage('signOut')}
        title="Elegir la cuenta que quieres desconectar">Cerrar sesión</button>
    </div>
    {status && <p role="status" className="text-forge-gold pl-1">{status}</p>}
  </div>;
}

export function ExtensionAccounts() {
  const snapshot = useSnapshot(window.electronAPI?.ext?.auth);
  if (!snapshot?.providers.length) return null;
  return <section className="border-t border-forge-border/60 pt-2">
    <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold px-3">Cuentas de extensiones</h3>
    <div className="max-h-48 overflow-y-auto sidebar-scroll">
      {snapshot.providers.map(provider => <Account key={provider.key} provider={provider} />)}
    </div>
  </section>;
}
