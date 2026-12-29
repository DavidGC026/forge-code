/** Normalize the manifest and the persisted registry through the same
 * limits. Never forward paths to extension artwork as renderer URLs. */
export type ViewContainer = { id: string; title: string; location: 'activitybar' | 'panel' };
export type ViewManifest = {
  id: string; name: string; container: string; type: 'tree' | 'webview';
  when?: string; visibility?: 'collapsed' | 'hidden'; order?: number;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function list(value: unknown) { return Array.isArray(value) ? value.slice(0, 64).map(record) : []; }
const title = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 192) : '';
const id = (value: unknown) =>
  typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,192}$/.test(value) ? value : '';

function flatten(value: unknown, key: string): Record<string, unknown>[] {
  if (Array.isArray(value)) return list(value);
  return Object.entries(record(value)).slice(0, 64).flatMap(([group, items]) =>
    list(items).map(item => ({ ...item, [key]: group }))).slice(0, 64);
}
export function readViews(value: unknown): ViewManifest[] {
  const result: ViewManifest[] = [];
  const seen = new Set<string>();
  for (const item of flatten(value, 'container')) {
    const key = id(item.id);
    const container = id(item.container);
    const name = title(item.name);
    if (!key || !container || !name || seen.has(key)) continue;
    if (item.type !== undefined && item.type !== 'tree' && item.type !== 'webview') continue;
    if (item.when !== undefined && (typeof item.when !== 'string' || item.when.length > 2048)) continue;
    seen.add(key);
    result.push({
      id: key, name, container, type: item.type === 'webview' ? 'webview' : 'tree',
      ...(typeof item.when === 'string' && { when: item.when }),
      ...((item.visibility === 'collapsed' || item.visibility === 'hidden') && { visibility: item.visibility }),
      ...(typeof item.order === 'number' && Number.isFinite(item.order) && { order: item.order }),
    });
  }
  return result;
}

export function readContainers(value: unknown): ViewContainer[] {
  const result: ViewContainer[] = [];
  const seen = new Set<string>();
  for (const item of flatten(value, 'location')) {
    const key = id(item.id);
    const name = title(item.title);
    if (!key || !name || seen.has(key) || (item.location !== 'activitybar' && item.location !== 'panel')) continue;
    seen.add(key);
    result.push({ id: key, title: name, location: item.location });
  }
  return result;
}
