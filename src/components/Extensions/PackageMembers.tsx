import { Check, ArrowUpRight } from 'lucide-react';
import { useStore } from '../../store';
import type { MarketplaceExtension } from '../../types';

function packageCard(id: string): MarketplaceExtension {
  const dot = id.lastIndexOf('.');
  const name = id.slice(dot + 1);
  return { id, name, displayName: name, namespace: id.slice(0, dot), description: '', version: '',
    iconUrl: null, downloadCount: 0, averageRating: null, reviewCount: 0, verified: false, deprecated: false, lastUpdated: null };
}

export default function PackageMembers({ members, title }: { members?: string[]; title: string }) {
  const installed = useStore(s => s.installedExtensions);
  const open = useStore(s => s.openExtensionDetail);
  if (!members?.length) return null;
  return <section className="mb-5">
    <h3 className="text-[11px] uppercase tracking-wider text-forge-text-dim mb-1.5">{title} · {members.length}</h3>
    <ul className="grid gap-1">
      {members.slice(0, 100).map(id => {
        const local = installed.find(ext => ext.id === id);
        return <li key={id}>
          <button title={local ? 'Abrir ficha instalada' : 'Consultar en Open VSX'}
            onClick={() => open(local ?? packageCard(id))}
            className="flex gap-2 items-center px-2 py-1.5 w-full rounded text-[12px] text-left bg-white/[.03] hover:bg-white/[.08]">
            <span className="truncate flex-1 font-mono text-[11px]">{id}</span>
            {local ? <><span className="text-[11px] text-forge-text-dim">{local.version}</span><Check size={12} className="text-emerald-300"/></> :
              <ArrowUpRight className="text-rose-300 shrink-0" size={13}/>}
          </button>
        </li>;
      })}
    </ul>
    {members.length > 100 && <p className="text-[11px] text-forge-text-dim">Se muestran los primeros 100 elementos.</p>}
  </section>;
}
