import path from 'path';
import { customResource } from './virtual-documents';
import { RpcError } from './rpc-protocol';

export interface WorkspaceGlob { base?: string; pattern: string }
export type FileOperation = { path: string } & (
  | { kind: 'create' | 'delete' }
  | { kind: 'rename'; target: string }
);
export interface WorkspaceFileEvent { id: string; kind: 'create' | 'change' | 'delete'; uri: string }

/** Remote resources retain their authority; path.join would corrupt `ssh://`. */
export function normalizeResource(value: string): string {
  const remote = /^([a-zA-Z][\w+.-]*:\/\/[^/]+)(\/.*)?$/.exec(value);
  if (remote) return remote[1] + path.posix.normalize(remote[2] || '/');
  return path.resolve(value);
}

export function joinResource(base: string, name: string): string {
  const segment = /^[a-zA-Z][\w+.-]*:\/\//.test(base) ? encodeURI(name) : name;
  return normalizeResource(`${base.replace(/\/$/, '')}/${segment}`);
}

export function parseWorkspaceGlob(value: unknown): WorkspaceGlob {
  if (typeof value === 'string') return { pattern: value };
  if (value && typeof value === 'object') {
    const body = value as Partial<WorkspaceGlob>;
    if (typeof body.pattern === 'string' && typeof body.base === 'string') {
      if (customResource(body.base)) throw new RpcError('INVALID_PAYLOAD', 'Una URI virtual necesita un proveedor de archivos.');
      return { pattern: body.pattern, base: normalizeResource(body.base) };
    }
  }
  throw new RpcError('INVALID_PAYLOAD', 'Se requiere un glob o un RelativePattern.');
}

export { compileWorkspaceGlob } from './glob-matcher';
