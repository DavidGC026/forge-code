import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { ArrowUpRight, Check, ChevronDown, Plus, UserCircle } from 'lucide-react';
import type { Profile, ProfileSnapshot } from '../../../electron/profiles/protocol';
import { cleanIpcError } from '../../store/utils/ipcError';
import Modal from '../ui/Modal';
import { action, primary } from './ExtensionIcon';

const useProfiles = create<{ open: boolean }>(() => ({ open: false }));
export const showProfiles = () => useProfiles.setState({ open: true });
const close = () => useProfiles.setState({ open: false });

export function ProfileButton() {
  const [profile, setProfile] = useState<Profile>();
  useEffect(() => {
    void window.electronAPI?.profiles?.snapshot().then(s => setProfile(s.current)).catch(() => {});
  }, []);
  if (!window.electronAPI?.profiles) return null;
  return <button title={'Perfiles · ' + (profile?.name ?? 'Forge Code')} aria-label="Perfiles de Forge"
    onClick={showProfiles} className="flex h-6 items-center gap-1.5 px-2 mr-1 rounded text-[11px] text-forge-text-dim hover:bg-forge-wash/5 hover:text-forge-text-strong">
    <UserCircle size={14}/>
    {profile && profile.id !== 'default' && <span className="max-w-[124px] truncate text-forge-gold">{profile.name}</span>}
    <ChevronDown size={10}/>
  </button>;
}

export function ProfileDialog() {
  const open = useProfiles(s => s.open);
  return open ? <ProfileSelector/> : null;
}

function ProfileSelector() {
  const [data, setData] = useState<ProfileSnapshot>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<string>();
  const fail = (e: unknown) => setError(cleanIpcError(e instanceof Error ? e.message : String(e)));
  const api = window.electronAPI.profiles;
  useEffect(() => { void api.snapshot().then(setData).catch(fail); }, [api]);
  const run = async (id?: string) => {
    if (busy) return;
    setError('');
    setCreated(undefined);
    setBusy(true);
    try {
      if (id) {
        await api.open(id);
        close();
      } else {
        const next = await api.create(name);
        setCreated(next.created.id);
        setData(next);
        setName('');
      }
    } catch (e) { fail(e); }
    finally { setBusy(false); }
  };
  return <Modal title="Perfiles de Forge" icon={<UserCircle size={16} className="text-forge-gold"/>}
    onClose={close} closeDisabled={busy}>
    <p className="text-[12px] leading-relaxed text-forge-text-dim">
      Cada perfil conserva sus extensiones, ajustes y carpetas de confianza.
      Puedes abrir varios perfiles en ventanas distintas.
    </p>
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void run(); }}>
      <input value={name} disabled={busy} onChange={e => setName(e.target.value)} maxLength={48}
        aria-label="Nombre del perfil" placeholder="Nombre del perfil nuevo" autoComplete="off"
        className="flex-1 min-w-0 px-2 py-1.5 rounded text-[12px] bg-forge-input border border-forge-border focus:border-forge-accent outline-none"/>
      <button type="submit" disabled={!data || !name.trim() || busy} className={primary}>
        <Plus size={13}/> Crear perfil
      </button>
    </form>
    {error && <p role="alert" className="text-[12px] text-forge-danger break-words">{error}</p>}
    <ul className="divide-y divide-forge-border/70 border-t border-forge-border/70 text-[12px]">
      {data?.profiles.slice().sort((a, b) => Number(b.id === created) - Number(a.id === created))
        .map(p => <li key={p.id} className="flex gap-2 items-center min-h-11 py-1">
          <span className="truncate" title={p.name}>{p.name}</span>
          {created === p.id && <span role="status" className="text-[11px] text-forge-gold">Nuevo</span>}
          {p.id === data.current.id
            ? <span className="ml-auto flex shrink-0 gap-1.5 items-center text-[11px] text-forge-success"><Check size={13}/>En uso</span>
            : <button className={action + ' ml-auto shrink-0'} aria-label={'Abrir perfil ' + p.name} disabled={busy}
              onClick={() => void run(p.id)}>Abrir <ArrowUpRight size={13}/></button>}
        </li>)}
    </ul>
  </Modal>;
}
