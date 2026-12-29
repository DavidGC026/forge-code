import type { InstalledExtension, MarketplaceExtension } from '../types';

export const filters = {
  installed: 'Instaladas', enabled: 'Habilitadas', disabled: 'Deshabilitadas',
  updates: 'Actualizaciones', recommended: 'Recomendadas', builtin: 'Integradas', market: 'Open VSX',
} as const;

export type ExtensionFilter = keyof typeof filters;

export function parseSearch(raw: string, fallback: ExtensionFilter) {
  const words = raw.trim().split(/\s+/);
  let filter: ExtensionFilter = fallback;
  const terms = words.filter(word => {
    const token = word.slice(1).toLowerCase();
    if (!word.startsWith('@') || !Object.prototype.hasOwnProperty.call(filters, token)) return true;
    filter = token as ExtensionFilter;
    return false;
  });
  return { filter, query: terms.join(' ') };
}

export function matches(query: string, ...values: string[]) {
  const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const text = normalize(values.join(' '));
  return normalize(query).split(/\s+/).every(term => text.includes(term));
}

export function selectInstalled(all: InstalledExtension[], filter: ExtensionFilter, query: string,
  updates: Record<string, string>) {
  return all.filter(item => {
    if (filter === 'enabled' && !item.enabled) return false;
    if (filter === 'disabled' && item.enabled) return false;
    if (filter === 'updates' && !updates[item.id]) return false;
    return matches(query, item.id, item.displayName, item.description, ...item.categories);
  }).sort((a, b) => a.displayName.localeCompare(b.displayName, 'es', { sensitivity: 'base' }));
}

export function extensionCard(input: InstalledExtension | MarketplaceExtension): MarketplaceExtension {
  if ('namespace' in input) return input;
  const dot = input.id.lastIndexOf('.');
  return {
    id: input.id, displayName: input.displayName, description: input.description,
    version: input.version, namespace: input.publisher || input.id.slice(0, dot), name: input.id.slice(dot + 1),
    downloadCount: 0, reviewCount: 0, iconUrl: null, averageRating: null,
    verified: false, deprecated: false, lastUpdated: null,
  };
}

export function packageCard(id: string): MarketplaceExtension {
  const dot = id.lastIndexOf('.');
  const name = id.slice(dot + 1);
  return { id, name, displayName: name, namespace: id.slice(0, dot), description: '', version: '',
    iconUrl: null, downloadCount: 0, averageRating: null, reviewCount: 0, verified: false, deprecated: false, lastUpdated: null };
}
