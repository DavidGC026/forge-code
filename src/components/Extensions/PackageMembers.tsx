import { Check, ArrowUpRight } from 'lucide-react';
import { useStore } from '../../store';
import { packageCard } from '../../extensions/extensionSearch';

export default function PackageMembers({ members, title }: { members?: string[]; title: string }) {
  const installed = useStore(s => s.installedExtensions);
  const open = useStore(s => s.openExtensionDetail);
  if (!members?.length) return null;
  return <section className="mb-5">
    <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold mb-1.5">{title} · {members.length}</h3>
    <ul className="grid gap-1">
      {members.slice(0, 100).map(id => {
        const local = installed.find(ext => ext.id === id);
        return <li key={id}>
          <button title={local ? 'Abrir ficha instalada' : 'Consultar en Open VSX'}
            onClick={() => open(local ?? packageCard(id))}
            className="flex gap-2 items-center px-2 py-1.5 w-full rounded text-[12px] text-left bg-forge-wash/[.03] hover:bg-forge-wash/[.08]">
            <span className="truncate flex-1 font-mono text-[11px]">{id}</span>
            {local ? <><span className="text-[11px] text-forge-text-dim">{local.version}</span><Check size={12} className="text-forge-success"/></> :
              <ArrowUpRight className="text-forge-accent shrink-0" size={13}/>}
          </button>
        </li>;
      })}
    </ul>
    {members.length > 100 && <p className="text-[11px] text-forge-text-dim">Se muestran los primeros 100 elementos.</p>}
  </section>;
}
