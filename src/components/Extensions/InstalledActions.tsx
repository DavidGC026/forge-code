import { useState, useSyncExternalStore } from 'react';
import { Power, RotateCcw, Trash2, Terminal, Braces, ArrowUpCircle } from 'lucide-react';
import { useStore } from '../../store';
import { monacoProviders } from '../../extensions/language';
import type { InstalledExtension } from '../../types';
import Modal from '../ui/Modal';
import { action, primary } from './ExtensionIcon';

export function InstalledActions({ item }: { item: InstalledExtension }) {
  const busy = useStore(s => s.extBusy);
  const toggle = useStore(s => s.setExtensionEnabled);
  const latest = useStore(s => s.extensionUpdates[item.id]);
  const update = useStore(s => s.updateExtension);
  const rollback = useStore(s => s.rollbackExtension);
  const uninstall = useStore(s => s.uninstallExtension);
  const installed = useStore(s => s.installedExtensions);
  const terminal = useStore(s => s.runAgentInTerminal);
  const selected = useStore(s => s.defaultFormatter);
  const select = useStore(s => s.setDefaultFormatter);
  const formatters = useSyncExternalStore(monacoProviders.subscribeFormatters, monacoProviders.getFormatters);
  const [confirm, setConfirm] = useState(false);
  const dependents = installed.filter(ext => ext.id !== item.id && ext.extensionDependencies?.includes(item.id));
  const agent = item.id.includes('cursor-agent') ? 'cursor-agent' :
    /(antigravity|[.-]agy$)/.test(item.id) ? 'agy' : null;
  return <div className="flex flex-wrap gap-1.5 mt-4">
    {latest && <button onClick={() => void update(item.id)} disabled={busy} className={primary}>
      <ArrowUpCircle size={13}/> Actualizar a {latest}
    </button>}
    <button className={action} disabled={busy} onClick={() => void toggle(item.id, !item.enabled)}>
      <Power size={13}/>{item.enabled ? 'Deshabilitar' : 'Habilitar'}
    </button>
    {item.previousVersion && <button className={action} onClick={() => void rollback(item.id)} disabled={busy}>
      <RotateCcw size={13}/>{item.previousVersion === latest ? 'Usar la copia local ' : 'Volver a '}{item.previousVersion}
    </button>}
    {item.enabled && formatters.includes(item.id) && <button className={action} aria-pressed={selected === item.id}
      onClick={() => select(selected === item.id ? 'auto' : item.id)}>
      <Braces size={13}/>{selected === item.id ? 'Volver al formato automático' : 'Usar para formatear'}
    </button>}
    {agent && <button className={action} onClick={() => terminal(agent)}>
      <Terminal size={13}/> Abrir {agent} en la terminal
    </button>}
    <button className={action} disabled={busy} onClick={() => setConfirm(true)}>
      <Trash2 size={13}/> Desinstalar
    </button>
    {confirm && <Modal title="Desinstalar extensión" icon={<Trash2 size={15}/>}
      onClose={() => setConfirm(false)} closeDisabled={busy} widthClass="w-[420px]"
      footer={<>
        <button className={action} disabled={busy} onClick={() => setConfirm(false)}>Cancelar</button>
        <button className={primary} disabled={busy} onClick={() => { setConfirm(false); void uninstall(item.id); }}>Desinstalar</button>
      </>}>
      <div className="px-5 py-4 text-[13px]">
        <p>Se eliminará <strong>{item.displayName}</strong> y su copia anterior si existe.</p>
        <code className="block text-[11px] text-forge-text-dim break-all mt-1">{item.id}</code>
        {dependents.length > 0 && <p className="text-forge-warning mt-3">Estas extensiones dependen de ella y podrían dejar de funcionar. {dependents.map(ext => ext.displayName).join(', ')}.</p>}
      </div>
    </Modal>}
  </div>;
}
