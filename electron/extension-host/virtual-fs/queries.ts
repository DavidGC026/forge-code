import { compileWorkspaceGlob } from '../../extensions/domain/glob-matcher';
import { customResource } from '../../extensions/domain/virtual-documents';
import { inMount, mountAddress, mountChild, type MountInfo } from '../../extensions/domain/virtual-files';
import { CancellationError } from '../vscode-api/primitives';
import { FileSystemError } from '../vscode-api/workspace-fs';

export type VirtualGlob = string | { base: string; pattern: string };
export function virtualBase(value?: VirtualGlob | null) {
  return !!value && typeof value !== 'string' && customResource(value.base);
}

export function virtualMatcher(value: VirtualGlob) {
  const compiled = compileWorkspaceGlob(typeof value === 'string' ? value : value.pattern);
  return (uri: string, root: string) => {
    const base = typeof value === 'string' ? root : value.base;
    const parsed = mountAddress(base);
    const address = mountAddress(uri);
    if (!parsed || !address || !inMount(parsed.uri, address.uri)) return false;
    return compiled.test(address.parts.slice(parsed.parts.length).join('/'));
  };
}

export type VirtualSearch = {
  folders(): MountInfo[];
  list(uri: string): Promise<[string, number][]>;
};

/** Only iterate folders exposed by the workbench. The extension host runs
 * glob matching, with a bounded number of trips to a file provider. */
export async function findVirtualFiles(
  source: VirtualSearch, include: VirtualGlob, exclude: VirtualGlob | null | undefined,
  limit: number, cancelled: () => boolean,
) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Cantidad de archivos inválida.');
  const base = typeof include !== 'string' ? mountAddress(include.base) : undefined;
  const roots = source.folders().filter(root => !base || inMount(root.uri, base.uri));
  if (typeof include !== 'string' && (!base || !roots.length)) throw FileSystemError.NoPermissions();
  if (!roots.length || !limit) return [];
  const match = virtualMatcher(include);
  const skip = exclude ? virtualMatcher(exclude) : undefined;
  const result: string[] = [];
  let visited = 0;
  let reads = 0;
  const deadline = Date.now() + 8000;
  for (const root of roots) {
    const check = () => {
      if (cancelled() || !source.folders().some(item => item.key === root.key)) throw new CancellationError();
      if (Date.now() > deadline || visited > 20000 || reads > 256) throw FileSystemError.Unavailable();
    };
    const queue = [base?.uri ?? root.uri];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      reads++;
      check();
      const parent = queue[cursor];
      const entries = await source.list(parent);
      check();
      for (const [name, type] of entries) {
        visited++;
        if (visited % 64 === 0) check();
        const uri = mountChild(parent, name);
        if (!uri || skip?.(uri, root.uri) || exclude === undefined && ['.git', '.hg', '.svn'].includes(name)) continue;
        if (type === 2) queue.push(uri);
        if (type === 1 && match(uri, root.uri)) {
          result.push(uri);
          if (result.length === Math.min(limit, 10000)) return result;
        }
      }
    }
  }
  return result;
}
