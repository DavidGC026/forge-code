import { policyFor } from '../domain/extension-updates';
import type { PackageSource } from '../domain/catalog';
import type { ExtensionPackageStore, StagedExtensionPackage } from './ports/extension-package-store';
import type { ExtensionRegistry } from './ports/extension-registry';
import { ExtensionInstallError } from '../domain/extension-install-error';
import type { InstalledExtensionRecord, NormalizedExtensionManifest } from '../domain/extension-manifest';
import { checkVscodeEngine, FORGE_VSCODE_API_VERSION } from '../domain/vscode-engine';

type Expected = {
  id: string; version: string; sha256?: string; source?: PackageSource;
  validate?: (manifest: NormalizedExtensionManifest) => void;
};

export interface InstallExtensionFromVsixOptions {
  packageStore: ExtensionPackageStore;
  registry: ExtensionRegistry;
  /** Emulated VS Code API level checked against `engines.vscode`. */
  apiVersion?: string;
  /** Diagnostics sink; defaults to console.warn. */
  warn?: (message: string) => void;
}

/**
 * Transactional install pipeline: stage → engine policy → commit → registry.
 * Any failure before the registry update leaves the active version and its
 * registry entry untouched; staging leftovers are always discarded.
 */
export class InstallExtensionFromVsix {
  private readonly apiVersion: string;
  private readonly warn: (message: string) => void;

  constructor(private readonly options: InstallExtensionFromVsixOptions) {
    this.apiVersion = options.apiVersion ?? FORGE_VSCODE_API_VERSION;
    this.warn = options.warn ?? ((message) => console.warn('[forge:ext]', message));
  }

  install(vsixPath: string, expected?: Expected): InstalledExtensionRecord {
    const staged = this.options.packageStore.stage(vsixPath);
    try {
      this.validate(staged, expected);
      return this.promote(staged, expected?.source);
    } finally {
      this.options.packageStore.abort(staged);
    }
  }

  /** Keep the parent invisible until dependencies omitted by the catalog
   * have also been resolved from the validated manifest. */
  async installWithDependencies(vsixPath: string, expected: Expected,
    ensure: (dependencies: string[]) => Promise<void>): Promise<InstalledExtensionRecord> {
    const staged = this.options.packageStore.stage(vsixPath);
    try {
      this.validate(staged, expected);
      await ensure(staged.manifest.extensionDependencies);
      return this.promote(staged, expected.source);
    } finally {
      this.options.packageStore.abort(staged);
    }
  }

  private validate(staged: StagedExtensionPackage, expected?: Expected) {
    if (expected) {
      if (staged.manifest.id !== expected.id)
        throw new ExtensionInstallError('identity-mismatch',
          'El identificador del VSIX no coincide con ' + expected.id + '.');
      if (staged.manifest.version !== expected.version)
        throw new ExtensionInstallError('version-mismatch',
          'El VSIX no contiene la versión solicitada de ' + expected.id + ' (' + expected.version + ').');
      if (expected.sha256 && staged.sha256 !== expected.sha256)
        throw new ExtensionInstallError('integrity-failed', 'El VSIX cambió antes de instalarse.');
    }
    expected?.validate?.(staged.manifest);
    const compatibility = checkVscodeEngine(staged.manifest.enginesVscode, this.apiVersion);
    if (compatibility === 'incompatible') {
      throw new ExtensionInstallError(
        'incompatible-engine',
        `"${staged.manifest.id}" requiere VS Code ${staged.manifest.enginesVscode} ` +
          `y Forge emula la API ${this.apiVersion}.`,
      );
    }
    if (compatibility === 'unknown' && staged.manifest.enginesVscode) {
      this.warn(
        `rango engines.vscode no reconocido "${staged.manifest.enginesVscode}" ` +
          `en ${staged.manifest.id}; se instala sin verificar compatibilidad.`,
      );
    }
  }

  private promote(staged: StagedExtensionPackage, source?: PackageSource) {
    // An upgrade keeps the user's enabled/disabled choice for the extension.
    const previous = this.options.registry.get(staged.manifest.id);
    const previousVersion = previous && previous.version !== staged.manifest.version
      ? { version: previous.version, ...(previous.sha256 && { sha256: previous.sha256 }),
          ...(previous.source && { source: previous.source }) }
      : previous?.previousVersion;
    const record = this.options.packageStore.commit(staged, dir => {
      const next: InstalledExtensionRecord = {
        ...staged.manifest, dir, sha256: staged.sha256, enabled: previous?.enabled ?? true,
        source: source ?? { kind: 'local' },
        ...(source?.kind === 'open-vsx' && previous?.source?.kind === 'open-vsx'
          && { updatePolicy: policyFor(previous) }),
        ...(previousVersion && { previousVersion }),
      };
      this.options.registry.upsert(next);
      return next;
    });
    try {
      const keep = [record.dir];
      if (previousVersion) {
        const retained = this.options.packageStore.installedVersionDir(record.id, previousVersion.version);
        if (retained) keep.push(retained);
      }
      this.options.packageStore.prune(record.id, keep);
    } catch (err) {
      this.warn(`no se pudieron limpiar versiones antiguas de ${record.id}: ${
        (err as Error).message
      }`);
    }
    return record;
  }
}
