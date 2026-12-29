import { contentScheme } from './virtual-documents';

export const mountLimits = {
  providers: 64, roots: 16, entries: 4096, names: 256 * 1024, size: 4 * 1024 * 1024, events: 256, pending: 64,
};
export const changeTypes = { Changed: 1, Created: 2, Deleted: 3 } as const;
export const filePermissions = { Readonly: 1 } as const;
export const fileOperations = ['stat', 'readFile', 'readDirectory', 'writeFile', 'createDirectory', 'rename', 'copy', 'delete'] as const;
export type ProviderOperation = typeof fileOperations[number];
export type ProviderCall = {
  operation: ProviderOperation; uri: string; target?: string; content?: string;
  overwrite?: boolean; create?: boolean; recursive?: boolean;
};
export type MountChange = { type: number; uri: string };
export type MountInfo = { key: number; name: string; owner: string; uri: string; writable: boolean };
export type VirtualFileUpdate =
  | { action: 'listen' }
  | { action: 'register'; id: number; scheme: string; readonly: boolean; caseSensitive: boolean }
  | { action: 'change'; id: number; changes: MountChange[] }
  | { action: 'dispose'; id: number };
export type MountNotice = { revision: number; folders: MountInfo[]; changes?: MountChange[] };
export type VirtualFileEvent =
  | { action: 'folders'; data: MountNotice }
  | { action: 'operate'; id: number; call: ProviderCall }
  | { action: 'watch' | 'unwatch'; id: number; key: number; uri: string };
export type FileReply = { ok: true; data?: unknown } | { ok: false; code: string };

export type MountedAddress = { uri: string; scheme: string; authority: string; parts: string[] };
export function mountName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 255 && name !== '.' && name !== '..' &&
    !/[/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) && !/%(?:2f|5c|2e|00)/i.test(name);
}

/** A strict hierarchical subset, shared with browser workers. Reject
 * ambiguous separators before URI parsing can silently normalize them. */
export function mountAddress(raw: unknown): MountedAddress | undefined {
  if (typeof raw !== 'string' || raw.length > 4096 || /[\0-\x1f\x7f\\?#]/.test(raw)) return;
  const match = /^([a-z_][a-z0-9_+.-]+):(?:\/\/([^/]*))?(\/.*)$/.exec(raw);
  if (!match || !contentScheme(match[1])) return;
  try {
    const [, scheme, encoded, path] = match;
    const authority = decodeURIComponent(encoded ?? '');
    if (authority && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,126}(?::\d{1,5})?$/.test(authority)) return;
    const parts = path === '/' ? [] : path.slice(1).replace(/\/$/, '').split('/').map(decodeURIComponent);
    if (parts.length > 64 || !parts.every(mountName)) return;
    const uri = scheme + ':' + (authority ? '//' + encodeURIComponent(authority) : '') + '/' +
      parts.map(encodeURIComponent).join('/');
    if (uri.length <= 4096) return { scheme, authority, parts, uri };
  } catch { /* Unpaired surrogates or invalid percent encoding. */ }
}

export function inMount(root: string, uri: string) {
  return uri === root || uri.startsWith(root.endsWith('/') ? root : root + '/');
}
export function mountChild(root: string, name: string) {
  if (!mountName(name)) return;
  try { return mountAddress((root.endsWith('/') ? root : root + '/') + encodeURIComponent(name))?.uri; }
  catch { return; }
}
export function fileStat(input: unknown, readonly = false) {
  const value = input as { ctime: number; mtime: number; type: number; size: number; permissions?: number };
  if (!value || ![1, 2].includes(value.type) ||
      ![value.ctime, value.mtime, value.size].every(n => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER) ||
      !Number.isSafeInteger(value.size)) return;
  return { type: value.type, ctime: value.ctime, mtime: value.mtime, size: value.size,
    ...((readonly || value.permissions === 1) && { permissions: 1 }) };
}

export function namedEntries(input: unknown, sensitive: boolean) {
  if (!Array.isArray(input) || input.length > mountLimits.entries) return;
  const names = new Set<string>();
  let size = 0;
  const result: [string, number][] = [];
  for (const item of input) {
    if (!Array.isArray(item) || !mountName(item[0]) || ![1, 2].includes(item[1])) return;
    const key = sensitive ? item[0] : item[0].toLowerCase();
    size += key.length;
    if (names.has(key) || size > mountLimits.names) return;
    names.add(key);
    result.push([item[0], item[1]]);
  }
  return result;
}

export function isVirtualBytes(input: unknown): input is string {
  return typeof input === 'string' && input.length <= Math.ceil(mountLimits.size / 3) * 4 &&
    input.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(input) &&
    input.length / 4 * 3 - (input.endsWith('==') ? 2 : input.endsWith('=') ? 1 : 0) <= mountLimits.size;
}

export type MountCandidate = { owner: string; scheme: string; readonly?: boolean };
export type MountSnapshot = {
  revision: number;
  available: MountCandidate[];
  folders: (MountInfo & { stamp: number })[];
};
export type MountResource = { key: number; uri: string };
export type MountedFile = { content: string; writable: boolean; key: number; owner: string; uri: string };
export type MountRequest =
  | { action: 'mount'; owner: string; uri: string; writable: boolean }
  | { action: 'unmount'; key: number }
  | MountResource & { action: 'list' | 'read' }
  | MountResource & { action: 'create'; name: string; directory: boolean }
  | MountResource & { action: 'rename'; name: string }
  | MountResource & { action: 'delete' }
  | MountResource & { action: 'save'; content: string; expected: string | null };
export type MountResponse = {
  mount: MountInfo;
  unmount: boolean;
  list: [string, number][];
  read: MountedFile;
  create: string;
  rename: string;
  delete: boolean;
  save: { saved: true } | { saved: false; disk: string | null };
};
export type MountApi = {
  snapshot(): Promise<MountSnapshot>;
  saveCopy(content: string): Promise<boolean>;
  request<T extends MountRequest>(query: T): Promise<MountResponse[T['action']]>;
  onChange(callback: (snapshot: MountSnapshot) => void): { dispose(): void };
};
