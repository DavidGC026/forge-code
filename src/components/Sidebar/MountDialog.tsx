import { useState } from 'react';
import { FolderOpenDot } from 'lucide-react';
import { mountAddress, type MountCandidate } from '../../../electron/extensions/domain/virtual-files';
import { cleanIpcError } from '../../store/utils/ipcError';
import { useMounts } from '../../extensions/mounts';
import { action, primary } from '../Extensions/ExtensionIcon';
import Modal from '../ui/Modal';

const field = 'w-full mt-1.5 rounded bg-forge-input px-2.5 py-2 border border-forge-border focus:border-forge-accent outline-none';
const id = (item: MountCandidate) => item.owner + '/' + item.scheme;

export default function MountDialog({ close }: { close: () => void }) {
  const options = useMounts(s => s.available);
  const [selected, select] = useState(() => id(options[0]));
  const [uri, address] = useState(() => options[0].scheme + ':/');
  const [writable, allow] = useState(false);
  const [pending, wait] = useState(false);
  const [error, showError] = useState('');
  const item = options.find(option => id(option) === selected);
  const valid = item && mountAddress(uri)?.scheme === item.scheme;
  const submit = async () => {
    if (!item || !valid || pending) return;
    wait(true);
    showError('');
    try {
      await window.electronAPI.ext.mounts.request({ action: 'mount', owner: item.owner, uri,
        writable: !item.readonly && writable });
      close();
    } catch (e) { showError(cleanIpcError((e as Error).message)); }
    finally { wait(false); }
  };
  return <Modal title="Abrir carpeta virtual" icon={<FolderOpenDot size={16} className="text-forge-gold"/>}
    onClose={close} closeDisabled={pending} widthClass="w-[460px]"
    footer={<>
      <button className={action} disabled={pending} onClick={close}>Cancelar</button>
      <button className={primary} type="submit" form="mount-folder" disabled={pending || !valid}>
        {pending ? 'Abriendo…' : 'Abrir carpeta'}
      </button>
    </>}>
    <form id="mount-folder" className="space-y-3 text-[12px]" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <label className="block">Extensión proveedora
        <select aria-label="Extensión proveedora" className={field} value={selected} disabled={pending} onChange={event => {
          const next = options.find(option => id(option) === event.target.value);
          if (next) { select(id(next)); address(next.scheme + ':/'); allow(false); showError(''); }
        }}>
          {options.map(option => <option key={id(option)} value={id(option)}>{option.scheme} · {option.owner}</option>)}
        </select>
      </label>
      <label className="block">Dirección de la carpeta
        <input aria-label="Dirección de la carpeta" value={uri} aria-invalid={!valid} className={field + ' font-mono'}
          autoFocus spellCheck={false} autoComplete="off" disabled={pending} maxLength={4096}
          onChange={e => { address(e.target.value); showError(''); }} />
      </label>
      {!valid && <p className="text-forge-gold">Usa una ruta absoluta del esquema elegido, sin «..», consulta ni fragmento.</p>}
      <label className="flex items-center gap-2 pt-1">
        <input type="checkbox" disabled={pending || item?.readonly} className="accent-forge-accent" checked={!item?.readonly && writable}
          onChange={e => allow(e.target.checked)}/>Permitir escritura en esta carpeta
      </label>
      <p className="text-forge-text-dim leading-relaxed">
        Las extensiones activas compatibles podrán leer esta carpeta durante la sesión.
        {item?.readonly ? ' El proveedor solo admite lectura.' : writable ?
          ' También podrán modificar y eliminar archivos.' : ' La escritura está desactivada.'}
      </p>
      {error && <p role="alert" className="text-forge-danger break-words">{error}</p>}
    </form>
  </Modal>;
}
