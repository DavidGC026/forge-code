import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, File, FilePlus2, Folder, FolderOpenDot, FolderPlus, LockKeyhole,
  MoreHorizontal, Pencil, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react';
import { mountChild, mountName, type MountSnapshot } from '../../../electron/extensions/domain/virtual-files';
import { refreshFolder, useMounts } from '../../extensions/mounts';
import { useStore } from '../../store';
import { cleanIpcError } from '../../store/utils/ipcError';
import { ResourceIcon } from '../Extensions/ResourceIcon';
import MountDialog from './MountDialog';

type Root = MountSnapshot['folders'][number];
type Item = { uri: string; directory: boolean; name: string; depth: number };
type Target = { root: Root; item: Item };
type Action = 'menu' | 'file' | 'folder' | 'rename' | 'delete';
const iconButton = 'shrink-0 p-1 rounded text-forge-text-dim hover:text-forge-text-strong hover:bg-forge-wash/10 focus-visible:outline-forge-accent';
const api = () => window.electronAPI.ext.mounts;
const message = (error: unknown) => cleanIpcError((error as Error).message);

function Actions({ root, item, close, reload }: Target & { close(): void; reload(): void }) {
  const [mode, set] = useState<Action>('menu');
  const [value, name] = useState('');
  const [busy, pending] = useState(false);
  const [error, show] = useState('');
  const open = useStore(s => s.openFilePath);
  const submit = async () => {
    if (busy) return;
    const key = root.key, uri = item.uri;
    pending(true);
    try {
      if (mode === 'file' || mode === 'folder') {
        const path = await api().request({ action: 'create', directory: mode === 'folder', key, uri, name: value });
        if (mode === 'file') {
          const result = await open(path);
          if (!result.success) useStore.setState({ saveError: result.message ?? 'No se pudo abrir el archivo.' });
        }
      } else if (mode === 'delete') await api().request({ action: 'delete', key, uri });
      else if (mode === 'rename') await api().request({ action: 'rename', key, uri, name: value });
      reload();
      close();
    } catch (e) { show(message(e)); }
    finally { pending(false); }
  };
  const choice = (next: Action, label: string, Icon: typeof File) =>
    <button className="flex w-full text-left items-center gap-2 px-2 py-1 rounded hover:bg-forge-wash/10"
      onClick={() => { set(next); if (next === 'rename') name(item.name); }}><Icon size={12}/>{label}</button>;
  const deleting = mode === 'delete';
  const label = mode === 'rename' ? 'Nuevo nombre' : mode === 'file' ? 'Nombre del archivo' : 'Nombre de la carpeta';
  return <div className="mx-2 my-1 rounded bg-forge-input border border-forge-border text-[12px] p-1"
    onKeyDown={e => { e.stopPropagation(); if (!busy && e.key === 'Escape') close(); }}>
    {mode === 'menu' ? <>
      {item.directory && choice('file', 'Nuevo archivo', FilePlus2)}
      {item.directory && choice('folder', 'Nueva carpeta', FolderPlus)}
      {item.depth > 0 && choice('rename', 'Cambiar nombre', Pencil)}
      {item.depth > 0 && choice('delete', 'Eliminar…', Trash2)}
    </> : <form onSubmit={e => { e.preventDefault(); void submit(); }} className="space-y-1 p-1">
      {deleting ? <p className="break-words">¿Eliminar «{item.name}» sin pasar por la papelera?</p> :
        <input autoFocus value={value} disabled={busy} maxLength={255} aria-label={label} placeholder={label}
          className="w-full rounded bg-forge-editor border border-forge-border focus:border-forge-accent outline-none px-2 py-1"
          onFocus={e => e.currentTarget.select()} onChange={e => { name(e.target.value); show(''); }}/>}
      {error && <p role="alert" className="text-forge-danger break-words">{error}</p>}
      <div className="flex justify-end flex-wrap gap-2 pt-1">
        <button type="button" className="text-forge-text-dim hover:text-forge-text" disabled={busy} onClick={close}>Cancelar</button>
        <button className="rounded-full bg-forge-accent text-forge-ink px-2 py-0.5 disabled:opacity-50" type="submit"
          disabled={busy || (!deleting && (!mountName(value) || !value.trim()))}>{deleting ? 'Eliminar' : mode === 'rename' ? 'Renombrar' : 'Crear'}</button>
      </div>
    </form>}
  </div>;
}

function Node({ root, item, version, reload }: Target & { version: number; reload(): void }) {
  const { depth, uri, name, directory } = item;
  const [expanded, expand] = useState(depth === 0);
  const [menu, toggle] = useState(false);
  const [items, display] = useState<Item[]>();
  const [error, show] = useState('');
  const open = useStore(s => s.openFilePath);
  const active = useStore(s => s.openTabs.find(tab => tab.id === s.activeTabId)?.path === uri);
  useEffect(() => {
    if (!directory || !expanded) return;
    let alive = true;
    show('');
    api().request({ action: 'list', key: root.key, uri }).then(list => {
      if (!alive) return;
      list.sort(([a, typeA], [b, typeB]) => typeB - typeA || a.localeCompare(b, 'es', { numeric: true }));
      display(list.flatMap(([child, type]) => {
        const target = mountChild(uri, child);
        return target ? [{ uri: target, name: child, depth: depth + 1, directory: type === 2 }] : [];
      }));
    }).catch(err => { if (alive) show(message(err)); });
    return () => { alive = false; };
  }, [directory, expanded, depth, root.key, root.stamp, uri, version]);
  const choose = async () => {
    if (directory) { expand(!expanded); return; }
    const result = await open(uri);
    if (!result.success) show(result.message ?? 'No se pudo abrir el archivo.');
    else show('');
  };
  const remove = async () => {
    try { await api().request({ action: 'unmount', key: root.key }); }
    catch (e) { useStore.setState({ saveError: message(e) }); }
  };
  const Caret = expanded ? ChevronDown : ChevronRight;
  const label = 'Acciones de ' + name;
  return <li className="min-w-0">
    <div className={'group flex items-center pr-1 h-[25px] ' + (active ? 'bg-forge-accent/15 text-forge-text-strong' : 'hover:bg-forge-wash/5')}
      style={{ paddingLeft: Math.min(8 + 12 * depth, 78) }}>
      <button className="flex flex-1 min-w-0 h-full items-center gap-1.5 text-left" aria-expanded={directory ? expanded : undefined}
        title={uri + (depth === 0 ? ' · ' + root.owner : '')} aria-label={name}
        aria-current={active ? 'page' : undefined} onClick={() => void choose()}>
        {directory ? <Caret size={12} className="shrink-0 text-forge-text-dim"/> : <span className="w-3 shrink-0"/>}
        {depth === 0 ? <FolderOpenDot size={15} className="shrink-0 text-forge-gold"/> :
          <ResourceIcon name={name} directory={directory} expanded={expanded} fallback={directory ?
            <Folder size={14} className="shrink-0 text-forge-gold"/> : <File size={13} className="shrink-0 text-forge-text-dim"/>}/>}
        <span className="truncate">{name}</span>
        {!depth && !root.writable && <LockKeyhole size={11} aria-label="Solo lectura" className="shrink-0 text-forge-gold"/>}
      </button>
      {root.writable && <button title={label} aria-label={label} aria-expanded={menu}
        className={iconButton + (depth && !menu ? ' opacity-0 group-hover:opacity-100 focus:opacity-100' : '')}
        onClick={() => toggle(!menu)}><MoreHorizontal size={14}/></button>}
      {!depth && <>
        <button className={iconButton} title="Actualizar" aria-label={'Actualizar ' + name} onClick={reload}><RefreshCw size={12}/></button>
        <button className={iconButton} title="Desconectar" aria-label={'Desconectar ' + name}
          onClick={() => void remove()}><Unplug size={13}/></button>
      </>}
    </div>
    {menu && root.writable && <Actions root={root} item={item} reload={() => { if (directory) expand(true); reload(); }}
      close={() => toggle(false)}/>}
    {error && <p className="mx-3 my-1 text-[11px] text-forge-danger break-words" role="alert">{error}</p>}
    {directory && expanded && <ul>
      {!error && !items?.length && <li className="px-3 py-1 text-[11px] text-forge-text-dim"
        style={{ paddingLeft: Math.min(38 + depth * 12, 80) }}>{items ? 'Carpeta vacía' : 'Leyendo…'}</li>}
      {items?.map(child => <Node key={child.uri} root={root} item={child} version={version} reload={reload}/>)}
    </ul>}
  </li>;
}

function FolderRoot({ root }: { root: Root }) {
  const [version, refresh] = useState(0);
  return <Node root={root} item={{ depth: 0, uri: root.uri, name: root.name, directory: true }} version={version}
    reload={() => { refresh(n => n + 1); void refreshFolder(root.key); }}/>;
}

export default function VirtualFolders() {
  const { folders, available } = useMounts();
  const [dialog, setDialog] = useState(false);
  const [expanded, expand] = useState(true);
  if (!folders.length && !available.length) return null;
  const Caret = expanded ? ChevronDown : ChevronRight;
  return <section aria-label="Carpetas virtuales" className="max-h-[55%] flex flex-col shrink-0 border-t border-forge-border">
    <div className="px-2 flex items-center gap-1 min-h-8 text-forge-text-dim">
      <button aria-expanded={expanded} className="flex items-center gap-1.5 flex-1 min-w-0 text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold hover:text-forge-accent"
        onClick={() => expand(!expanded)}>
        <Caret size={12} className="shrink-0"/><span className="truncate">Carpetas virtuales</span>
      </button>
      <button disabled={!available.length} aria-label="Abrir carpeta virtual" title="Abrir carpeta virtual"
        className={iconButton} onClick={() => { expand(true); setDialog(true); }}><Plus size={15}/></button>
    </div>
    {expanded && folders.length > 0 && <ul className="text-[13px] pb-1 overflow-y-auto sidebar-scroll">
      {folders.map(root => <FolderRoot key={root.key} root={root}/>)}
    </ul>}
    {dialog && available.length > 0 && <MountDialog close={() => setDialog(false)}/>}
  </section>;
}
