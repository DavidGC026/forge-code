import type { CatalogChoice } from '../domain/catalog';
import type { CatalogExtensionMetadata, ExtensionCatalog } from './ports/extension-catalog';
import type { ExtensionRegistry } from './ports/extension-registry';
import type { InstallExtensionFromVsix } from './install-extension-from-vsix';
import { ExtensionInstallError } from '../domain/extension-install-error';
import type { InstalledExtensionRecord } from '../domain/extension-manifest';

export interface InstallExtensionByIdOptions {
  catalog: ExtensionCatalog;
  installer: InstallExtensionFromVsix;
  registry: ExtensionRegistry;
  deleteTempFile: (filePath: string) => void;
  warn?: (message: string) => void;
  maxExtensions?: number;
}

type OnInstalled = (id: string) => void;

export class InstallExtensionById {
  constructor(private readonly options: InstallExtensionByIdOptions) {}

  install(extensionId: string, choice?: CatalogChoice, onInstalled?: OnInstalled) {
    return new InstallPlan(this.options, extensionId.trim().toLowerCase(), choice, onInstalled).run();
  }
}

/** Each operation shares one metadata snapshot per id. Required dependency
 * trees resolve first. Optional pack members are attempted only after
 * installing their parent, each with its own required dependency tree. */
class InstallPlan {
  private readonly metadata = new Map<string, Promise<CatalogExtensionMetadata>>();
  private readonly active = new Set<string>();
  private readonly optional = new Set<string>();
  private readonly warn: (message: string) => void;
  private readonly limit: number;

  constructor(private options: InstallExtensionByIdOptions, private root: string,
    private choice?: CatalogChoice, private onInstalled?: OnInstalled) {
    this.warn = options.warn ?? (message => console.warn('[forge:ext]', message));
    this.limit = options.maxExtensions ?? 32;
  }

  async run(): Promise<InstalledExtensionRecord> {
    const result = await this.installTree(this.root);
    for (const id of this.optional) {
      if (this.options.registry.get(id)) continue;
      try {
        await this.installTree(id);
      } catch (error) {
        this.warn('Se omitió la extensión opcional ' + id + '. ' + (error as Error).message);
      }
    }
    return result;
  }

  private async installTree(id: string) {
    await this.resolve(id, new Set());
    return this.visit(id);
  }

  private async resolve(id: string, seen: Set<string>): Promise<void> {
    if (seen.has(id) || this.active.has(id) || (id !== this.root && this.options.registry.get(id))) return;
    seen.add(id);
    if (!this.metadata.has(id)) {
      if (this.metadata.size >= this.limit) throw new ExtensionInstallError('dependency-failed',
        'La resolución de dependencias superó ' + this.limit + ' extensiones.');
      this.metadata.set(id, this.options.catalog.latestMetadata(id, id === this.root ? this.choice : undefined));
    }
    const info = await this.metadata.get(id)!;
    for (const dependency of info.extensionDependencies) {
      try {
        await this.resolve(dependency, seen);
      } catch (err) { throw this.failure(id, dependency, err); }
    }
  }

  private failure(id: string, dependency: string, err: unknown) {
    if (err instanceof ExtensionInstallError && err.code === 'dependency-failed') return err;
    return new ExtensionInstallError('dependency-failed',
      id + ' requiere ' + dependency + '. ' + (err as Error).message);
  }

  private async ensure(id: string, dependencies: string[]) {
    for (const dependency of dependencies) {
      if (this.active.has(dependency) || this.options.registry.get(dependency)) continue;
      try {
        // Some registries omit dependencies that are present in the VSIX.
        if (!this.metadata.has(dependency)) await this.resolve(dependency, new Set());
        await this.visit(dependency);
      } catch (err) { throw this.failure(id, dependency, err); }
    }
  }

  private enqueue(members: string[]) {
    for (const member of members) {
      if (this.optional.size >= this.limit) {
        this.warn('Se alcanzó el límite de extensiones opcionales por instalación.');
        break;
      }
      if (member !== this.root) this.optional.add(member);
    }
  }

  private async visit(id: string): Promise<InstalledExtensionRecord> {
    const meta = await this.metadata.get(id)!;
    this.active.add(id);
    try {
      await this.ensure(id, meta.extensionDependencies);
      const { file, sha256, source } = await this.options.catalog.downloadVsix(meta);
      try {
        const record = await this.options.installer.installWithDependencies(
          file, { id, version: meta.version, sha256, source }, deps => this.ensure(id, deps),
        );
        this.onInstalled?.(record.id);
        this.enqueue(record.extensionPack);
        this.enqueue(meta.extensionPack);
        return record;
      } finally {
        try { this.options.deleteTempFile(file); }
        catch { this.warn('No se pudo retirar el archivo temporal de ' + id + '.'); }
      }
    } finally { this.active.delete(id); }
  }
}
