import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { maxFile, maxFiles, maxTotal, packageName, type PackageFile } from '../../../../ssh-host/wire';
import { resolveEntryPoint } from '../../../../extension-host/module-loader';
import type { ExtensionHostDescriptor } from '../../../domain/rpc-protocol';

export type Transfer = { files: PackageFile[]; digest: string; size: number };

/** Collect one version only. Check again immediately before transferring
 * the exact bytes shown in the approval dialog, including package.json. */
export async function collectPackage(root: string, descriptor: ExtensionHostDescriptor): Promise<Transfer> {
  const { id, version, dir, main } = descriptor;
  const installed = path.resolve(dir);
  const relative = path.relative(path.resolve(root), installed).split(path.sep);
  if (descriptor.target !== 'ssh' || !main || !/^[\w-]+\.[\w.-]+$/i.test(id) ||
      relative[0] !== id.toLowerCase() || relative.length > 2 || (relative.length === 2 && relative[1] !== version)) {
    throw new Error('La extensión SSH debe proceder del almacén de Forge.');
  }
  const expected = path.join(await fs.promises.realpath(root), ...relative);
  if (await fs.promises.realpath(installed) !== expected || (await fs.promises.lstat(installed)).isSymbolicLink())
    throw new Error('La instalación SSH no puede ser un enlace.');
  const names = new Set<string>();
  const files: PackageFile[] = [];
  const hash = createHash('sha256');
  let size = 0, count = 0;

  async function walk(folder: string, prefix: string) {
    const entries = await fs.promises.readdir(folder, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      if (++count > maxFiles) throw new Error('El paquete SSH supera las 10 000 entradas.');
      const name = packageName(prefix + entry.name);
      const target = path.join(folder, entry.name);
      if (entry.isSymbolicLink() || await fs.promises.realpath(target) !== target)
        throw new Error('El paquete SSH contiene un enlace.');
      if (entry.isDirectory()) { await walk(target, name + '/'); continue; }
      if (!entry.isFile()) throw new Error('El paquete SSH contiene una entrada especial.');
      const file = await fs.promises.open(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxFile || size + stat.size > maxTotal)
          throw new Error('Se requieren archivos normales de hasta 16 MiB y 64 MiB por extensión SSH.');
        const content = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < stat.size) {
          const { bytesRead } = await file.read(content, offset, stat.size - offset, offset);
          if (!bytesRead) throw new Error('La extensión cambió durante la lectura.');
          offset += bytesRead;
        }
        names.add(path.resolve(installed, name));
        hash.update(JSON.stringify([name, content.length])).update(content);
        files.push({ name, content });
        size += stat.size;
      } finally { await file.close(); }
    }
  }
  await walk(expected, '');
  const manifest = files.find(file => file.name === 'package.json');
  const meta = manifest && JSON.parse(manifest.content.toString('utf8'));
  if (!meta || (meta.publisher + '.' + meta.name).toLowerCase() !== id.toLowerCase() ||
      meta.version !== version || meta.main !== main) throw new Error('El manifiesto SSH no coincide con la instalación.');
  const entry = resolveEntryPoint(descriptor, { realpath: file => file, isFile: file => names.has(file) });
  if (!entry.ok || !/\.c?js$/i.test(entry.entryPoint))
    throw new Error('El punto de entrada de Node debe estar dentro del paquete SSH.');
  return { files, size, digest: hash.digest('hex') };
}
