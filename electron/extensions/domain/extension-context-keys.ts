import { RpcError } from './rpc-protocol';

type Scalar = boolean | string | number;
export type ContextValue = Scalar | Scalar[] | Record<string, Scalar>;
export type ContextItems = [string, ContextValue][];

const builtins = new Set([
  'workspaceOpen', 'workspaceFolderCount', 'editorIsOpen', 'editorLangId', 'editorTextFocus',
  'sidebarVisible', 'sideBarVisible', 'panelVisible', 'gitOpenRepositoryCount', 'activeViewlet',
  'view', 'viewItem', 'viewContainer', 'focusedView', 'isLinux', 'isMac', 'isWindows', 'isWeb',
  'isWorkspaceTrusted', 'explorerResourceIsFolder', 'editorReadonly', 'inputFocus', 'inDebugMode',
  '__proto__', 'constructor', 'prototype',
]);
function invalid(): never {
  throw new RpcError('INVALID_PAYLOAD', 'Clave de contexto reservada, inválida o demasiado grande.');
}
function scalar(value: unknown): value is Scalar {
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.length <= 4096);
}
export function contextPair(key: unknown, raw: unknown): [string, ContextValue | null] {
  if (typeof key !== 'string' || !/^[\w.:/-]{1,192}$/.test(key) || builtins.has(key)
    || /^(?:config\.|resource[A-Z]|workspaceTrust|forge\.internal\.)/.test(key)) invalid();
  if (raw == null) return [key, null];
  if (scalar(raw)) return [key, raw];
  let value: ContextValue;
  if (Array.isArray(raw)) {
    if (raw.length > 256 || !raw.every(scalar)) invalid();
    value = [...raw];
  } else {
    if (typeof raw !== 'object') invalid();
    const entries = Object.entries(raw);
    if (entries.length > 256 || entries.some(([k, v]) => k.length > 256 || !scalar(v))) invalid();
    value = Object.fromEntries(entries);
  }
  if (JSON.stringify(value).length > 8192) invalid();
  return [key, value];
}

export class ExtensionContextKeys {
  private values = new Map<string, { owner: string; value: ContextValue }>();
  list(): ContextItems {
    return [...this.values].map(([key, entry]) => [key, entry.value]);
  }
  set(owner: string, key: string, value: ContextValue | null) {
    const previous = this.values.get(key);
    if (previous && previous.owner !== owner) invalid();
    if (value === null) return this.values.delete(key);
    if (previous?.value === value) return false;
    if (!previous && (this.values.size >= 512 ||
        [...this.values.values()].filter(entry => entry.owner === owner).length >= 128)) invalid();
    this.values.set(key, { owner, value });
    return true;
  }
  release(owner?: string) {
    const before = this.values.size;
    for (const [key, item] of this.values) if (!owner || item.owner === owner) this.values.delete(key);
    return this.values.size !== before;
  }
}
