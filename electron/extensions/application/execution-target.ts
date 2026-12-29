import path from 'path';
import { validSpan } from '../domain/diagnostics';

export type ExecutionTarget = {
  path: string; startLine: number; startCharacter: number; endLine: number; endCharacter: number;
};
export type LocationAccess = {
  trusted(): boolean;
  workspace(): string | null;
  authorise(owner: string, target: string): Promise<string>;
  file(path: string): Promise<boolean>;
};

export function inside(root: string, target: string) {
  const rel = path.relative(root, target);
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/** Click targets are requested by opaque id and checked when opened.
 * The workspace itself may have been opened through a symlink. */
export async function executionTarget(ports: LocationAccess, owner: string, input: unknown) {
  const value = input as ExecutionTarget;
  const root = ports.workspace();
  if (!root || !ports.trusted() || !validSpan(value) || typeof value.path !== 'string' ||
      value.path.length > 4096 || value.path.includes('\0') || !path.isAbsolute(value.path)) return;
  try {
    const base = await ports.authorise(owner, root);
    if (!inside(root, value.path) && !inside(base, value.path)) return;
    const file = await ports.authorise(owner, value.path);
    if (!inside(base, file) || !await ports.file(file) || !ports.trusted() || root !== ports.workspace()) return;
    const { startLine, startCharacter, endLine, endCharacter } = value;
    return { path: path.join(root, path.relative(base, file)), startLine, startCharacter, endLine, endCharacter };
  } catch { return; }
}
