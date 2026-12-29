import { catalogVersion, extensionId, type CatalogVersion } from '../../domain/catalog';
import { ExtensionInstallError } from '../../domain/extension-install-error';
import { compareExtensionVersions } from '../../domain/extension-version';
import { checkVscodeEngine } from '../../domain/vscode-engine';
import type { RegistryHttp } from './http';

export type Artifacts = { download: string; sha256?: string; signature?: string; publicKey?: string };
export type Fields = Record<string, unknown>;
export function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

export function referenceIds(value: unknown) {
  const ids = new Set<string>();
  for (const reference of Array.isArray(value) ? value : []) {
    const { namespace, extension } = fields(reference);
    const id = extensionId(typeof reference === 'string' ? reference :
      typeof namespace === 'string' && typeof extension === 'string' ? namespace + '.' + extension : '');
    if (id) ids.add(id);
  }
  return [...ids];
}

export function registryId(input: unknown) {
  const id = extensionId(input);
  if (!id) throw new ExtensionInstallError('not-found', 'Usa un identificador de extensión como esbenp.prettier-vscode.');
  return id;
}

export type Release = {
  id: string;
  info: CatalogVersion;
  data: Fields;
};

export function release(id: string, input: unknown): Release | null {
  const data = fields(input);
  const { version, namespace, name } = data;
  if (!catalogVersion(version) || typeof namespace !== 'string' || typeof name !== 'string' ||
      (namespace + '.' + name).toLowerCase() !== id) return null;
  const engine = fields(data.engines).vscode;
  const range = typeof engine === 'string' ? engine : null;
  const target = typeof data.targetPlatform === 'string' ? data.targetPlatform : 'universal';
  return {
    id, data,
    info: {
      version, targetPlatform: target, preRelease: data.preRelease === true || version.split('+')[0].includes('-'),
      engine: range, compatible: checkVscodeEngine(range) === 'compatible',
      available: typeof fields(data.files).download === 'string' && data.downloadable !== false && !data.deprecated,
      timestamp: typeof data.timestamp === 'string' ? data.timestamp : null,
    },
  };
}

export function preferPlatform(entries: Release[], platform: string) {
  const platforms = [platform, 'universal', 'web'];
  const selected = new Map<string, Release>();
  for (const item of entries) {
    const { version, targetPlatform } = item.info;
    const priority = platforms.indexOf(targetPlatform);
    if (priority < 0) continue;
    const previous = selected.get(version);
    if (!previous || priority < platforms.indexOf(previous.info.targetPlatform)) selected.set(version, item);
  }
  return [...selected.values()].sort((a, b) => compareExtensionVersions(b.info.version, a.info.version));
}

export function artifacts(http: RegistryHttp, item: Release): Artifacts {
  const { data, info } = item;
  const raw = fields(data.files);
  const route = '/api/' + data.namespace + '/' + data.name + '/';
  const suffix = info.version + '/file/';
  function artifact(field: string, extension: string) {
    const value = raw[field];
    if (value == null) return;
    const url = http.url(value);
    const prefixes = [route + info.targetPlatform + '/' + suffix];
    if (info.targetPlatform === 'universal') prefixes.push(route + suffix);
    const valid = prefixes.some(prefix => {
      const rest = url.pathname.slice(prefix.length);
      return url.pathname.startsWith(prefix) && /^[\w.+@-]+$/.test(rest) && rest.endsWith(extension);
    });
    if (url.search || !valid) throw new ExtensionInstallError('integrity-failed', 'El recurso no pertenece a la versión elegida.');
    return url.href;
  }
  const download = artifact('download', '.vsix');
  if (!download) throw new ExtensionInstallError('download-failed', 'La versión elegida no tiene un paquete descargable.');
  return {
    download, signature: artifact('signature', '.sigzip'), sha256: artifact('sha256', '.sha256'),
    publicKey: raw.publicKey == null ? undefined : http.url(raw.publicKey).href,
  };
}
