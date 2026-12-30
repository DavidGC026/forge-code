import { ShieldCheck, FileArchive } from 'lucide-react';
import type { InstalledExtension } from '../../types';
import ExtensionRuntimeSection from '../ExtensionRuntimeSection';
import PackageMembers from './PackageMembers';

const proof = {
  signature: 'Firma de Open VSX verificada', sha256: 'SHA-256 verificado', unverified: 'Sin comprobante del registro',
};

function Origin({ item }: { item: InstalledExtension }) {
  const source = item.source;
  const fromStore = source?.kind === 'open-vsx';
  const Icon = fromStore && source.verification !== 'unverified' ? ShieldCheck : FileArchive;
  return <section className="min-w-0 mb-5 text-[12px]">
    <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold mb-2">Paquete instalado</h3>
    <div className="flex items-center gap-2"><Icon size={14} className="text-forge-gold shrink-0"/>
      {fromStore ? proof[source.verification] : source?.kind === 'local' ? 'VSIX local' : 'Origen sin registrar'}
    </div>
    <div className="mt-1 text-[11px] text-forge-text-dim">
      {fromStore && <p>{source.targetPlatform} · {source.preRelease ? 'Preliminar' : 'Estable'}</p>}
      {item.enginesVscode && <p>API de VS Code solicitada · {item.enginesVscode}</p>}
    </div>
    {item.sha256 && <details className="mt-1 text-[11px]">
      <summary className="w-fit cursor-pointer text-forge-text-dim hover:text-forge-text">SHA-256 del VSIX</summary>
      <code className="mt-1 block break-all">{item.sha256}</code>
    </details>}
  </section>;
}

export default function InstalledOverview({ item }: { item: InstalledExtension }) {
  const { supportedContributions, pendingContributions, blockers } = item.compatibility;
  const failures = blockers.filter(b => b.kind === 'contribution-load-failed');
  return <>
    <div className="grid gap-x-8" style={{gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))'}}>
      <ExtensionRuntimeSection extensionId={item.id}/>
      <Origin item={item}/>
    </div>
    {(supportedContributions.length + pendingContributions.length > 0 || failures.length > 0) &&
      <section className="mb-5 text-[12px]">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold mb-2">Contribuciones del manifiesto</h3>
        {!!supportedContributions.length && <p className="mb-1 break-words">
          <span className="text-forge-success">Compatibles · </span>{supportedContributions.join(', ')}
        </p>}
        {!!pendingContributions.length && <p className="mb-1 break-words">
          <span className="text-forge-warning">Pendientes · </span>{pendingContributions.join(', ')}
        </p>}
        {failures.map(f => <p key={f.contribution} className="text-forge-warning">{f.contribution} · {f.loaded} de {f.declared} disponibles.</p>)}
      </section>}
    <PackageMembers title="Dependencias" members={item.extensionDependencies}/>
    <PackageMembers title="Incluidas en el paquete" members={item.extensionPack}/>
  </>;
}
