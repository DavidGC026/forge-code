import { compileWorkspaceGlob } from './glob-matcher';
import { editorPattern } from './custom-editors';
import { viewTitle, viewType } from './webviews';

export type NotebookDeclaration = {
  type: string; displayName: string; priority: 'default' | 'option';
  selector: { filenamePattern: string; excludeFileNamePattern?: string }[];
};
export type RendererDeclaration = {
  id: string; displayName: string; entrypoint: string; mimeTypes: string[];
  requiresMessaging: 'never' | 'optional' | 'always';
};
export const validMime = (value: unknown): value is string => typeof value === 'string' &&
  value.length <= 160 && /^[\w.+-]+\/[\w.+-]+$/.test(value);

export function readNotebooks(raw: unknown) {
  const result: NotebookDeclaration[] = [];
  if (!Array.isArray(raw)) return result;
  for (const entry of raw.slice(0, 32)) {
    const displayName = viewTitle(entry?.displayName);
    if (!displayName || !viewType(entry?.type) || !Array.isArray(entry?.selector) ||
        result.some(item => item.type === entry.type)) continue;
    const selector: NotebookDeclaration['selector'] = [];
    for (const filter of entry.selector.slice(0, 24)) {
      const filenamePattern = editorPattern(filter?.filenamePattern);
      const excludeFileNamePattern = editorPattern(filter?.excludeFileNamePattern);
      if (!filenamePattern || (filter.excludeFileNamePattern !== undefined && !excludeFileNamePattern)) continue;
      selector.push({ filenamePattern, ...(excludeFileNamePattern && { excludeFileNamePattern }) });
    }
    if (selector.length) result.push({
      type: entry.type, displayName, priority: entry.priority === 'option' ? 'option' : 'default', selector,
    });
  }
  return result;
}

export function matchesNotebook(book: NotebookDeclaration, relative: string) {
  if (!relative || relative.length > 4096) return false;
  const normalized = relative.toLowerCase();
  const name = normalized.split('/').pop() ?? '';
  const accepts = (pattern: string) => compileWorkspaceGlob(pattern.toLowerCase())
    .test(pattern.includes('/') ? normalized : name);
  return book.selector.some(filter => {
    try {
      return accepts(filter.filenamePattern) && !(filter.excludeFileNamePattern && accepts(filter.excludeFileNamePattern));
    } catch { return false; }
  });
}

export function readNotebookRenderers(raw: unknown) {
  const result: RendererDeclaration[] = [];
  if (!Array.isArray(raw)) return result;
  for (const item of raw.slice(0, 64)) {
    const displayName = viewTitle(item?.displayName);
    const file = typeof item?.entrypoint === 'string' ? item.entrypoint.replace(/^\.\//, '') : '';
    if (!displayName || !viewType(item.id) || result.some(r => r.id === item.id) || !Array.isArray(item.mimeTypes) ||
      file.length > 512 || !/\.m?js$/i.test(file) || /[\\?#:\u0000-\u001f]/.test(file) ||
      file.split('/').some((part: string) => !part || part === '.' || part === '..')) continue;
    const mimeTypes = [...new Set<string>(item.mimeTypes.slice(0, 32).filter(validMime))];
    if (!mimeTypes.length) continue;
    const value = item.requiresMessaging;
    result.push({ id: item.id, displayName, entrypoint: file, mimeTypes,
      requiresMessaging: value === 'optional' || value === 'always' ? value : 'never' });
  }
  return result;
}
