import { useState } from 'react';
import { Loader2, Server } from 'lucide-react';
import { useStore } from '../../store';
import { cleanIpcError } from '../../store/utils/ipcError';
import type { InstalledExtension } from '../../types';

export function SshPermission({ extension }: { extension: InstalledExtension }) {
  const ssh = extension.placement?.ssh;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = useStore(state => state.workspacePath);
  const refresh = useStore(state => state.refreshExtensions);
  if (!ssh || current !== ssh.workspace) return null;
  const { workspace, authorized } = ssh;
  const host = decodeURIComponent(workspace.slice(6).split('/')[0]);
  const label = authorized ? 'Retirar permiso SSH' : 'Permitir por SSH';

  const change = async () => {
    setBusy(true);
    setError('');
    try {
      const changed = await window.electronAPI.ext.setSshPermission(workspace, extension.id, extension.version, !authorized);
      if (changed) await refresh();
    } catch (err) {
      setError(cleanIpcError((err as Error).message));
    } finally { setBusy(false); }
  };
  return (
    <div className="my-2 min-w-0 text-[11px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <button type="button" disabled={busy} onClick={() => void change()}
          aria-label={label + ' · ' + extension.displayName}
          className="inline-flex items-center gap-1.5 rounded border border-forge-border bg-forge-input px-2 py-1 text-forge-text hover:border-forge-accent focus-visible:outline-forge-accent disabled:opacity-60">
          {busy ? <Loader2 className="animate-spin" size={12} /> : <Server size={12} />}
          {busy ? 'Verificando…' : label}
        </button>
        <span className="truncate font-mono text-forge-text-dim" title={host}>{host}</span>
      </div>
      {error && <p className="mt-1 break-words text-forge-danger" role="alert">{error}</p>}
    </div>
  );
}
