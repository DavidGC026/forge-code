import fs from 'node:fs';
import path from 'node:path';

/** Path checks shared by native agent tools and workspace metadata. Keep
 * the spelling used by the editor but reject links below the chosen root. */
export function localPath(root: string, input: string) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || typeof input !== 'string' ||
    !input || input.includes('\0') || /^[a-z][a-z0-9+.-]*:\/\//i.test(input))
    throw new Error('Se requiere una ruta de proyecto local.');
  const target = path.resolve(root, input);
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('La ruta está fuera del proyecto.');
  }
  const parts = relative.split(path.sep).filter(Boolean);
  let current = path.resolve(root);
  const base = fs.realpathSync(current);
  if (!fs.statSync(base).isDirectory()) throw new Error('La carpeta del proyecto no está disponible.');
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) ||
      (index < parts.length - 1 && !stat.isDirectory()) || (stat.isFile() && stat.nlink > 1))
      throw new Error('Esta operación requiere una ruta sin enlaces y archivos regulares.');
    if (fs.realpathSync(current) !== path.resolve(base, ...parts.slice(0, index + 1)))
      throw new Error('La ruta del proyecto ha cambiado.');
  }
  return { target, parts };
}

export function readLocalText(filename: string, limit: number): string | null {
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink > 1 || stat.size > limit)
    throw new Error('Se requiere un archivo de texto de hasta ' + limit + ' bytes, sin enlaces.');
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const current = fs.fstatSync(fd);
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.nlink > 1 || !current.isFile())
      throw new Error('El archivo cambió al abrirlo.');
    const buffer = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = fs.readSync(fd, buffer, size, buffer.length - size, size);
      if (!count) break;
      size += count;
    }
    if (size !== stat.size) throw new Error('El archivo cambió al leerlo.');
    const bytes = buffer.subarray(0, size);
    const text = bytes.toString('utf8');
    if (text.includes('\0') || !Buffer.from(text).equals(bytes)) throw new Error('El archivo no es texto UTF-8 válido.');
    return text;
  } finally { fs.closeSync(fd); }
}
