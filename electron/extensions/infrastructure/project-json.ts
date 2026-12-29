import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { parseJsonc } from './jsonc';

/** Only read bounded, regular files directly under a known configuration
 * directory. Never accept a path received from an extension or the UI. */
export async function projectJson(root: string, folder: '.forge' | '.vscode', name: 'extensions.json' | 'tasks.json', limit: number) {
  try {
    const base = await fs.realpath(root);
    const parent = path.join(base, folder);
    const file = path.join(parent, name);
    if (!(await fs.lstat(parent)).isDirectory() || await fs.realpath(parent) !== parent)
      throw new Error('Se requiere una carpeta local.');
    const before = await fs.lstat(file);
    if (!before.isFile() || before.size > limit) throw new Error('Archivo inválido o demasiado grande.');
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > limit || stat.ino !== before.ino || stat.dev !== before.dev ||
          await fs.realpath(file) !== file) throw new Error('El archivo cambió durante la lectura.');
      const bytes = Buffer.alloc(stat.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== stat.size) throw new Error('El archivo cambió durante la lectura.');
      return parseJsonc(bytes.toString('utf8', 0, offset).replace(/^\uFEFF/, ''));
    } finally { await handle.close(); }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
}
