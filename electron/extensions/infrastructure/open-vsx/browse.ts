import type {
  MarketplaceExtensionPayload, MarketplaceExtensionDetailPayload, MarketplaceSearchPayload,
} from '../../domain/extension-dto';
import { catalogVersion, extensionId } from '../../domain/catalog';
import { ExtensionInstallError } from '../../domain/extension-install-error';
import { fields, referenceIds, registryId, type Fields } from './releases';
import type { RegistryHttp } from './http';

const integer = (value: unknown, fallback = 0) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
const string = (value: unknown, limit = 256) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null;
const strings = (value: unknown) => Array.isArray(value)
  ? value.slice(0, 128).map(v => string(v)).filter((v): v is string => !!v) : [];

function external(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {}
  return null;
}

function asset(http: RegistryHttp, data: Fields, field: string) {
  try {
    const url = http.url(fields(data.files)[field]);
    const prefix = '/api/' + data.namespace + '/' + data.name + '/';
    const suffix = url.pathname.slice(prefix.length);
    if (url.pathname.startsWith(prefix) && !url.search && /^(?:[\w-]+\/)?[\w.+-]+\/file\/[^/]+$/.test(suffix) &&
        suffix.split('/file/')[0].split('/').pop() === data.version) return url.href;
  } catch {}
  return null;
}

export function marketplaceCard(http: RegistryHttp, raw: unknown): MarketplaceExtensionPayload | null {
  const data = fields(raw);
  const { namespace, name, version, averageRating } = data;
  if (typeof namespace !== 'string' || typeof name !== 'string' || !catalogVersion(version)) return null;
  const id = extensionId(namespace + '.' + name);
  if (!id || name.includes('.') || (namespace + '.' + name).toLowerCase() !== id) return null;
  return {
    id, namespace, name, version, displayName: string(data.displayName) ?? name,
    description: string(data.description, 2048) ?? '', iconUrl: asset(http, data, 'icon'),
    downloadCount: integer(data.downloadCount), reviewCount: integer(data.reviewCount),
    averageRating: typeof averageRating === 'number' && averageRating >= 0 && averageRating <= 5 ? averageRating : null,
    verified: data.verified === true, deprecated: data.deprecated === true, lastUpdated: string(data.timestamp, 64),
  };
}

export async function searchCatalog(http: RegistryHttp, query: string, size = 24, offset = 0): Promise<MarketplaceSearchPayload> {
  const limit = Math.max(1, Math.min(50, integer(size, 24)));
  const start = Math.min(integer(offset), 100_000);
  const params = new URLSearchParams({ size: String(limit), offset: String(start), sortBy: 'relevance', sortOrder: 'desc' });
  const clean = query.trim().slice(0, 256);
  if (clean) params.set('query', clean);
  const data = fields(await http.json('/api/-/search?' + params));
  if (data.error || !Array.isArray(data.extensions))
    throw new ExtensionInstallError('download-failed', 'Open VSX no devolvió una lista de extensiones.');
  const raw = data.extensions.slice(0, limit);
  const extensions = new Map<string, MarketplaceExtensionPayload>();
  for (const entry of raw) {
    const card = marketplaceCard(http, entry);
    if (card && !extensions.has(card.id)) extensions.set(card.id, card);
  }
  // The search endpoint can echo offset=0 on later pages. Count even
  // discarded rows so the next request cannot repeat the same window.
  const next = start + raw.length;
  const total = integer(data.totalSize, next);
  return {
    total, extensions: [...extensions.values()],
    nextOffset: raw.length && next < total && next <= 100_000 ? next : null,
  };
}

export async function catalogDetail(http: RegistryHttp, input: string, raw?: Fields): Promise<MarketplaceExtensionDetailPayload> {
  const id = registryId(input);
  const dot = id.lastIndexOf('.');
  const data = raw ?? fields(await http.json('/api/' + id.slice(0, dot) + '/' + id.slice(dot + 1) + '/latest'));
  const card = marketplaceCard(http, data);
  if (!card || card.id !== id)
    throw new ExtensionInstallError('not-found', 'No se encontró esta extensión en Open VSX.');
  const url = asset(http, data, 'readme');
  let readme: string | null = null;
  if (url) {
    try { readme = await http.text(url, 512 * 1024); } catch { /* optional */ }
  }
  const engines = Object.fromEntries(Object.entries(fields(data.engines))
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length < 256).slice(0, 20));
  return {
    ...card, readme, categories: strings(data.categories), tags: strings(data.tags).filter(v => !v.startsWith('__')),
    license: string(data.license), homepage: external(data.homepage), repository: external(data.repository),
    bugs: external(data.bugs), engines, preRelease: data.preRelease === true || card.version.split('+')[0].includes('-'),
    publishedBy: string(fields(data.publishedBy).loginName), targetPlatform: string(data.targetPlatform) ?? 'universal',
    extensionDependencies: referenceIds(data.dependencies), extensionPack: referenceIds(data.bundledExtensions),
  };
}
