import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { maxArchiveBytes } from '../../zip';
import type { CatalogDownload, CatalogExtensionMetadata, ExtensionCatalog } from '../application/ports/extension-catalog';
import { catalogChoice, type CatalogChoice } from '../domain/catalog';
import { ExtensionInstallError } from '../domain/extension-install-error';
import { FORGE_VSCODE_API_VERSION } from '../domain/vscode-engine';
import { RegistryHttp, type CatalogFetch } from './open-vsx/http';
import { catalogDetail, searchCatalog } from './open-vsx/browse';
import { verifyPackage } from './open-vsx/integrity';
import { artifacts, fields, preferPlatform, referenceIds, registryId, release, type Release } from './open-vsx/releases';

export type { CatalogFetch };

export type OpenVsxCatalogOptions = {
  tempDir: () => string;
  fetchImpl?: CatalogFetch;
  baseUrl?: string;
  platform?: string;
};
type Cached = { timestamp: number; releases: Promise<Release[]> };

/** Selection and download use one metadata snapshot per release. No
 * "latest" lookup is allowed between dependency resolution and install. */
export class OpenVsxCatalog implements ExtensionCatalog {
  readonly http: RegistryHttp;
  private platform: string;
  private cache = new Map<string, Cached>();
  private plans = new WeakMap<CatalogExtensionMetadata, Release>();
  constructor(private options: OpenVsxCatalogOptions) {
    this.http = new RegistryHttp(options.fetchImpl ?? fetch, options.baseUrl);
    this.platform = options.platform ?? process.platform + '-' + (process.arch === 'arm' ? 'armhf' : process.arch);
  }

  private async query(id: string, version?: string) {
    const releases: Release[] = [];
    let offset = 0;
    for (let page = 0; page < 6; page++) {
      const params = new URLSearchParams({ extensionId: id, includeAllVersions: 'true', size: '100', offset: String(offset) });
      if (version) params.set('extensionVersion', version);
      const result = fields(await this.http.json('/api/v2/-/query?' + params));
      if (result.error || !Array.isArray(result.extensions))
        throw new ExtensionInstallError('download-failed', 'Open VSX no devolvió la lista de versiones.');
      for (const raw of result.extensions) {
        const entry = release(id, raw);
        if (entry && (!version || entry.info.version === version)) releases.push(entry);
      }
      offset += result.extensions.length;
      if (!result.extensions.length || offset >= Number(result.totalSize) || version ||
        preferPlatform(releases, this.platform).length >= 60) break;
    }
    return preferPlatform(releases, this.platform);
  }

  private list(id: string, version?: string) {
    const key = id + '@' + (version ?? '*');
    const recent = this.cache.get(key);
    if (recent && Date.now() - recent.timestamp < 60_000) return recent.releases;
    const releases = this.query(id, version);
    this.cache.delete(key);
    if (this.cache.size >= 24) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { timestamp: Date.now(), releases });
    releases.catch(() => { if (this.cache.get(key)?.releases === releases) this.cache.delete(key); });
    return releases;
  }

  search(query: string, size?: number, offset?: number) {
    return searchCatalog(this.http, query, size, offset);
  }

  async detail(extension: string, version?: string) {
    const id = registryId(extension);
    catalogChoice({ version });
    let candidates = await this.list(id);
    if (version && !candidates.some(entry => entry.info.version === version)) candidates = await this.list(id, version);
    const selected = version ? candidates.find(entry => entry.info.version === version)
      : candidates.find(({ info }) => info.available && info.compatible && !info.preRelease) ?? candidates[0];
    if (!selected && version) throw new ExtensionInstallError('not-found', 'Esta versión no está disponible.');
    return catalogDetail(this.http, id, selected?.data);
  }

  async versions(extension: string) {
    return (await this.list(registryId(extension))).map(item => item.info);
  }

  async latestMetadata(extension: string, selection?: CatalogChoice): Promise<CatalogExtensionMetadata> {
    const id = registryId(extension);
    const { version, channel } = catalogChoice(selection);
    const releases = await this.list(id, version);
    const item = releases.find(({ info }) => info.available && info.compatible &&
      (!info.preRelease || channel === 'preview'));
    if (!item) {
      if (!releases.length) throw new ExtensionInstallError('not-found', 'No hay una versión para este equipo de ' + id + '.');
      throw new ExtensionInstallError('incompatible-engine', 'No se encontró una versión disponible de ' + id +
        ' para la API ' + FORGE_VSCODE_API_VERSION + ' en el canal seleccionado.');
    }
    const meta = {
      id, version: item.info.version, extensionDependencies: referenceIds(item.data.dependencies),
      extensionPack: referenceIds(item.data.bundledExtensions),
    };
    this.plans.set(meta, item);
    return meta;
  }

  async downloadVsix(metadata: CatalogExtensionMetadata): Promise<CatalogDownload> {
    const item = this.plans.get(metadata);
    if (!item || metadata.id !== item.id || metadata.version !== item.info.version)
      throw new ExtensionInstallError('integrity-failed', 'El paquete no coincide con la selección.');
    const files = artifacts(this.http, item);
    const buffer = await this.http.bytes(files.download, maxArchiveBytes, 120_000);
    const { sha256, verification } = await verifyPackage(this.http, files, buffer);
    const file = path.join(this.options.tempDir(), 'forge-vsix-' + crypto.randomUUID() + '.vsix');
    const handle = await fs.promises.open(file, 'wx', 0o600);
    try {
      try { await handle.writeFile(buffer); } finally { await handle.close(); }
    } catch (error) {
      await fs.promises.rm(file, { force: true });
      throw error;
    }
    const { targetPlatform, preRelease } = item.info;
    return { file, sha256, source: { kind: 'open-vsx', targetPlatform, preRelease, verification } };
  }
}
