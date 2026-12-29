import { catalogDetail, searchCatalog } from '../../electron/extensions/infrastructure/open-vsx/browse';
import { RegistryHttp } from '../../electron/extensions/infrastructure/open-vsx/http';

// Vite's browser preview has no IPC bridge. Keep its read-only requests
// subject to the same parsing, URL and response limits as the desktop.
const browser = () => new RegistryHttp((input, init) => fetch(input, init));

export function searchOpenVsx(query: string, size: number, offset: number) {
  const api = window.electronAPI?.ext;
  return api?.searchOpenVsx
    ? api.searchOpenVsx(query, size, offset)
    : searchCatalog(browser(), query, size, offset);
}

export function getCatalogDetail(id: string, version?: string) {
  const api = window.electronAPI?.ext;
  return api?.detail ? api.detail(id, version) : catalogDetail(browser(), id);
}
