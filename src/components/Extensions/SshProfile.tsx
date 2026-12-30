import { useEffect, useState } from 'react';
import { Check, Loader2, Server } from 'lucide-react';
import type { SshPackage, SshPreferences, SshProfile, SshSelection } from '../../../electron/extensions/domain/ssh-profile';
import { parseRemoteWorkspaceUri } from '../../../electron/extensions/domain/ssh-workspace';
import { useStore } from '../../store';
import { cleanIpcError } from '../../store/utils/ipcError';
import Modal from '../ui/Modal';
import { action, primary } from './ExtensionIcon';

const same = (a: SshPackage, b: SshPackage) => a.id === b.id && a.version === b.version;
const label = (item: SshPackage) => item.id + ' ' + item.version;
const select = 'block w-full text-[12px] border border-forge-border bg-forge-input rounded px-1 py-1.5 mt-1';

function Settings({ value, onChange }: { value: SshPreferences; onChange(settings: SshPreferences): void }) {
  const tabSize = useStore(s => s.tabSize);
  const set = (key: keyof SshPreferences, next: number | boolean | string | undefined) => {
    const data = { ...value, [key]: next };
    if (next === undefined) delete data[key];
    onChange(data);
  };
  const eol = value['files.eol'];
  return <div className="grid grid-cols-3 gap-2 pt-2 text-forge-text-dim">
    <label>Tabulación
      <select className={select} aria-label="Tabulación" value={value['editor.tabSize'] ?? ''}
        onChange={e => set('editor.tabSize', Number(e.target.value) || undefined)}>
        <option value="">Sin compartir</option>
        {Array.from({ length: 32 }, (_, n) => <option key={n} value={n + 1}>{n + 1}{tabSize === n + 1 ? ' · local' : ''}</option>)}
      </select>
    </label>
    <label>Sangría
      <select className={select} aria-label="Sangría" value={String(value['editor.insertSpaces'] ?? '')}
        onChange={e => set('editor.insertSpaces', e.target.value ? e.target.value === 'true' : undefined)}>
        <option value="">Sin compartir</option>
        <option value="true">Espacios</option><option value="false">Tabuladores</option>
      </select>
    </label>
    <label>Fin de línea
      <select className={select} aria-label="Fin de línea" value={eol === '\n' ? 'lf' : eol === '\r\n' ? 'crlf' : eol ?? ''}
        onChange={e => set('files.eol', ({ lf: '\n', crlf: '\r\n', auto: 'auto' } as Record<string, string>)[e.target.value])}>
        <option value="">Sin compartir</option>
        <option value="auto">Automático</option><option value="lf">LF</option><option value="crlf">CRLF</option>
      </select>
    </label>
  </div>;
}

function SelectionDialog({ workspace, close }: { workspace: string; close(): void }) {
  const [profile, update] = useState<SshProfile>();
  const [draft, selectDraft] = useState<SshSelection>({ packages: [], settings: {} });
  const [error, show] = useState('');
  const [result, report] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useStore(s => s.refreshExtensions);
  const { target, path } = parseRemoteWorkspaceUri(workspace);
  const request = window.electronAPI.ext.sshProfile;
  const fail = (error: unknown) => show(cleanIpcError((error as Error).message));
  useEffect(() => {
    let current = true;
    request({ action: 'get', workspace }).then(value => {
      if (!current) return;
      update(value);
      selectDraft(value.current);
    }).catch(fail);
    return () => { current = false; };
  }, [request, workspace]);
  const change = (value: SshSelection) => {
    selectDraft(value);
    report('');
    show('');
  };
  const load = () => {
    const saved = profile?.saved;
    if (!profile || !saved) return;
    const missing = saved.packages.filter(pkg => !profile.choices.some(item => same(item, pkg)));
    change({ settings: saved.settings, packages: saved.packages.filter(item => !missing.includes(item)) });
    if (missing.length) show('Se omitieron versiones ausentes o deshabilitadas. ' + missing.map(label).join(', '));
    else report('Selección cargada para revisión. Los permisos siguen iguales.');
  };
  const run = async (action: 'save' | 'apply' | 'forget') => {
    if (!profile || busy) return;
    setBusy(true);
    show('');
    report('');
    try {
      const reply = await request(action === 'forget' ? { action, workspace } :
        { action, workspace, selection: draft, revision: profile.revision });
      update(reply);
      if (action === 'apply') {
        if (reply.cancelled) report('Cancelado. Se mantienen los permisos anteriores.');
        else { await refresh(); close(); }
      } else report(action === 'forget' ? 'Se eliminó la selección guardada.' : 'Selección guardada en este perfil. Los permisos siguen iguales.');
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  };
  const granting = draft.packages.length;
  return <Modal title="Extensiones y ajustes SSH" onClose={close} closeDisabled={busy}
    icon={<Server size={16} className="text-forge-gold"/>} widthClass="w-[530px]"
    footer={<>
      <button className={action + ' mr-auto'} onClick={() => void run('save')} disabled={busy || !profile}>Guardar selección</button>
      <button className={action} onClick={close} disabled={busy}>Cerrar</button>
      <button className={primary} disabled={busy || !profile} onClick={() => void run('apply')}>
        {busy && <Loader2 size={13} className="animate-spin"/>}
        {granting ? 'Aplicar a esta sesión' : profile?.current.packages.length ? 'Retirar permisos' : 'Aplicar ajustes'}
      </button>
    </>}>
    <div className="text-[12px] space-y-3">
      <div className="text-forge-text-strong break-words"><b>{target}</b><div className="text-forge-text-dim font-mono break-all mt-1">{path}</div></div>
      <p className="leading-relaxed text-forge-text-dim">
        Al aplicar, las extensiones marcadas reemplazarán los permisos de esta sesión.
        Se te pedirá confirmar cada versión antes de ejecutarla en el servidor.
      </p>
      {profile?.saved && <div className="flex gap-2 items-center">
        <button disabled={busy} className={action} onClick={load}>Cargar selección guardada</button>
        <button disabled={busy} className="ml-auto hover:underline text-forge-text-dim" onClick={() => void run('forget')}>Olvidar selección</button>
      </div>}
      <fieldset disabled={busy || !profile} className="min-w-0">
        <legend className="font-medium mb-1">Extensiones · {granting} {granting === 1 ? 'seleccionada' : 'seleccionadas'}</legend>
        <div className="divide-y divide-forge-border/60 border-y border-forge-border/80 max-h-48 overflow-y-auto sidebar-scroll">
          {profile?.choices.map(item => {
            const selected = draft.packages.some(p => same(p, item));
            const active = profile.current.packages.some(p => same(p, item));
            return <label key={item.id} className="flex min-h-9 items-center gap-2 py-1 cursor-pointer">
              <input type="checkbox" aria-label={label(item)} className="accent-forge-accent" checked={selected}
                onChange={() => change({ ...draft, packages: selected ? draft.packages.filter(p => !same(p, item)) : [...draft.packages, item] })} />
              <span className="truncate" title={item.id}>{item.id}</span><span className="font-mono text-forge-text-dim">{item.version}</span>
              {active && <span className="ml-auto text-forge-success inline-flex items-center gap-1"><Check size={12}/>Autorizada</span>}
            </label>;
          })}
          {!profile?.choices.length && <p className="py-2 text-forge-text-dim">
            {profile ? 'No hay extensiones habilitadas para el servidor.' : error ? 'Sin conexión' : 'Cargando…'}
          </p>}
        </div>
        <p className="font-medium mt-3">Preferencias para el servidor</p>
        <Settings value={draft.settings} onChange={settings => change({ ...draft, settings })}/>
      </fieldset>
      <p className="text-[11px] leading-relaxed text-forge-text-dim">
        Guardar solo recuerda la selección en este perfil y para esta carpeta. Los permisos caducan al desconectar.
      </p>
      {result && <p role="status" className="text-forge-gold">{result}</p>}
      {error && <p role="alert" className="break-words text-forge-danger">{error}</p>}
    </div>
  </Modal>;
}

export default function SshProfileButton() {
  const [open, setOpen] = useState(false);
  const trust = useStore(s => s.workspaceTrust);
  const workspace = useStore(s => s.workspacePath);
  const disabled = useStore(s => s.safeMode.active);
  const count = useStore(s => s.installedExtensions.filter(item => item.placement?.ssh?.authorized).length);
  if (!trust.remote || !workspace || trust.state !== 'trusted' || trust.workspace !== workspace || disabled) return null;
  return <>
    <button onClick={() => setOpen(true)} aria-label="Extensiones y ajustes SSH" className={action + ' mt-2 w-full'}>
      <Server size={13}/> Selección SSH · {count}
    </button>
    {open && <SelectionDialog key={workspace} workspace={workspace} close={() => setOpen(false)}/>}
  </>;
}
