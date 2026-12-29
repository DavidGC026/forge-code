import path from 'node:path';
import { saveBytes } from '../../../document-save';
import { bookLimits } from '../../domain/notebook-data';
import { inside } from '../execution-target';
import type { ExtensionFileSystemPort } from '../extension-file-system';

export type BookAccess = {
  fs: Pick<ExtensionFileSystemPort, 'readFile' | 'stat' | 'realpath'>;
  authorise(owner: string, target: string, mode: 'read' | 'write'): Promise<string>;
};
export type BookPath = { owner: string; file: string; root: string };
export type DiskRevision = { target: string; bytes: Buffer };

export function relativeFile(root: string | null, file: string) {
  if (!root || !path.isAbsolute(root) || typeof file !== 'string' || file.length > 4096 ||
      file.includes('\0') || !path.isAbsolute(file) || file !== path.resolve(file) || !inside(root, file)) return;
  return path.relative(root, file).split(path.sep).join('/');
}

/** The serializer receives bytes only. Opening a symlink never grants
 * permission to follow it to another destination on a later save. */
export class NotebookStorage {
  constructor(private access: BookAccess) {}

  private async locate({ root, owner, file }: BookPath, mode: 'read' | 'write') {
    if (!relativeFile(root, file)) throw new Error('El cuaderno debe estar dentro del proyecto.');
    const base = await this.access.fs.realpath(root);
    const target = await this.access.authorise(owner, file, mode);
    if (!inside(base, target)) throw new Error('El cuaderno está fuera del proyecto.');
    return target;
  }

  async read(source: BookPath): Promise<DiskRevision> {
    const target = await this.locate(source, 'read');
    const stat = await this.access.fs.stat(target);
    if (!(stat.type & 1) || stat.size > bookLimits.raw) throw new Error('Se requiere un archivo de hasta 8 MiB.');
    const bytes = Buffer.from(await this.access.fs.readFile(target));
    if (bytes.length > bookLimits.raw || await this.locate(source, 'read') !== target)
      throw new Error('El archivo cambió al abrirlo.');
    return { target, bytes };
  }

  async check(source: BookPath, target: string) {
    if (await this.locate(source, 'read') !== target) throw new Error('Cambió la ruta del cuaderno.');
  }

  async save(source: BookPath, target: string, bytes: Buffer, expected: Buffer | null, current: () => boolean) {
    const file = await this.locate(source, 'write');
    if (file !== target || !current()) throw new Error('Cambió el destino o la sesión de edición.');
    return saveBytes(target, bytes, expected, bookLimits.raw);
  }
}
