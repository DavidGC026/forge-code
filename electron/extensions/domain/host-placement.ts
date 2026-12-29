import type { ExtensionCapabilitiesManifest } from './extension-manifest';
import { isActivatableUnderTrust, type WorkspaceTrustState } from './workspace-trust';

export type HostTarget = 'node' | 'web' | 'ssh';
export type WorkspaceLocation = 'empty' | 'local' | 'ssh' | 'virtual';
export type HostPlacement = {
  target: HostTarget | 'declarative' | 'blocked';
  reason: string;
  workspace: WorkspaceLocation;
  entry?: string;
  limited?: boolean;
  ssh?: { workspace: string; authorized: boolean };
};
type Source = {
  id: string; enabled: boolean; main: string | null; browser: string | null;
  extensionKind: readonly string[]; capabilities: ExtensionCapabilitiesManifest;
};
export type PlacementOptions = {
  workspace: string | null; trust: WorkspaceTrustState; safeMode: boolean;
  worker: boolean; remote: boolean;
};

export function workspaceLocation(value: string | null): WorkspaceLocation {
  if (!value) return 'empty';
  if (/^ssh:\/\//i.test(value)) return 'ssh';
  if (/^[A-Za-z]:[/\\]/.test(value) || /^file:/i.test(value)) return 'local';
  return /^[A-Za-z][A-Za-z\d+.-]*:/.test(value) ? 'virtual' : 'local';
}

/** Centralize selection so the report, activation index and startup
 * descriptors agree. A missing remote grant never turns a workspace
 * extension into a local Node process. */
export function placeExtension(source: Source, options: PlacementOptions): HostPlacement {
  const workspace = workspaceLocation(options.workspace);
  const block = (reason: string): HostPlacement => ({ target: 'blocked', reason, workspace });
  if (!source.enabled) return block('La extensión está deshabilitada.');
  if (!source.main && !source.browser) return {
    target: 'declarative', workspace, reason: 'Forge carga sus contribuciones sin activar código de la extensión.',
  };
  if (options.safeMode) return block('El modo seguro impide ejecutar extensiones.');
  if (!isActivatableUnderTrust(source, options.trust)) return block('Esta extensión necesita una carpeta de confianza.');
  const virtual = source.capabilities.virtualWorkspaces;
  if (workspace === 'virtual' && virtual.supported === 'unsupported')
    return block('La extensión declara que necesita un sistema de archivos físico.');
  const limited = workspace === 'virtual' && virtual.supported === 'limited' ||
    options.trust === 'restricted' && source.capabilities.untrustedWorkspaces.supported === 'limited';

  function choose(target: HostTarget, entry: string, reason: string): HostPlacement {
    return { target, workspace, entry, reason, ...(limited && { limited }) };
  }
  const kinds = source.extensionKind.filter(kind => kind === 'ui' || kind === 'workspace' || kind === 'web');
  if (!kinds.length) kinds.push('workspace');
  for (const kind of kinds) {
    if (kind === 'web') {
      if (source.browser && options.worker) return choose('web', source.browser, 'El manifiesto solicita un Web Worker.');
    } else if (source.main) {
      if (kind === 'ui') return choose('node', source.main, 'La extensión solicita ejecutarse junto a la interfaz.');
      if (workspace !== 'ssh') return choose('node', source.main,
        workspace === 'virtual' ? 'La extensión admite recursos virtuales.' : 'El entorno de trabajo y Node están en este equipo.');
      if (options.remote && options.trust === 'trusted')
        return choose('ssh', source.main, 'La extensión de proyecto se ejecuta en el equipo SSH autorizado.');
    }
  }
  if (source.browser && options.worker) return choose('web', source.browser,
    source.main ? 'Se usa la versión web compatible con este entorno.' : 'La extensión declara una entrada para navegador.');
  if (workspace === 'ssh' && source.main && kinds.includes('workspace')) return block(
    options.trust === 'trusted' ? 'Falta habilitar esta extensión en la carpeta SSH.' :
      'Para ejecutar código en el equipo SSH se requiere autorización para esa carpeta.');
  return block(source.browser ? 'El entorno web no está disponible.' : 'El manifiesto no ofrece una entrada para este entorno.');
}

export function executable(placement: HostPlacement): placement is HostPlacement & { target: HostTarget; entry: string } {
  return placement.target !== 'blocked' && placement.target !== 'declarative' && !!placement.entry;
}
