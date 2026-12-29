import { CloudOff, FolderOpenDot, LockKeyhole, RefreshCw, Save } from 'lucide-react';
import { useStore } from '../../store';
import type { Tab } from '../../types';
import { refreshFolder } from '../../extensions/mounts';

export default function MountedToolbar({ tab }: { tab: Tab }) {
  const save = useStore(state => state.saveFile);
  const { key, owner, disconnected, writable, error } = tab.mounted!;
  const Icon = disconnected ? CloudOff : writable ? FolderOpenDot : LockKeyhole;
  const status = disconnected ? tab.isUnsaved ? 'Desconectado · Cambios en memoria' : 'Copia local guardada' :
    error ? 'Sin actualizar' : writable ? 'Carpeta virtual' : 'Solo lectura';
  return <div className="h-[30px] shrink-0 flex items-center gap-2 border-b border-forge-border/70 bg-forge-editor px-3 text-xs text-forge-text-dim">
    <Icon size={13} className="shrink-0 text-forge-gold" />
    <span className={disconnected || error ? 'text-forge-gold truncate' : 'shrink-0'} title={error}>{status}</span>
    <span className="truncate" title={owner}>{owner}</span>
    <span className="ml-auto min-w-0 truncate" title={disconnected || tab.path}>{tab.name}</span>
    {!disconnected && <button aria-label="Actualizar archivo virtual" className="forge-toolbar-button" disabled={tab.isUnsaved}
      title={tab.isUnsaved ? 'Guarda tus cambios antes de actualizar' : error || 'Actualizar archivo virtual'}
      onClick={() => void refreshFolder(key)}><RefreshCw size={13}/></button>}
    {(writable || disconnected) && <button className="forge-toolbar-button gap-1 shrink-0" onClick={() => void save(tab.id)}
      aria-label={disconnected ? 'Guardar copia local' : 'Guardar archivo virtual'} title={disconnected ? 'Guardar copia local' : 'Guardar archivo virtual'}>
      <Save size={13}/>{disconnected && <span>Guardar copia local</span>}
    </button>}
  </div>;
}
