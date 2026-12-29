import { createHash } from 'node:crypto';
import { readArchive, readZipEntries, ZipError, type ZipEntry } from '../../zip';
import { ExtensionInstallError } from '../domain/extension-install-error';

export const contentPrefix = 'extension/';
const manifestEntry = 'extension/package.json';
const maxManifest = 2 * 1024 * 1024;
type Limits = { files: number; perFile: number; total: number };
const unsafe = () => new ExtensionInstallError('unsafe-path', 'El VSIX contiene una ruta ambigua o no admitida.');

function paths(entry: ZipEntry, seen: Set<string>, folders: Set<string>) {
  const parts = entry.name.slice(contentPrefix.length).split('/');
  if (parts.length > 128 || parts.some(part => !part || part.length > 255 || part.endsWith('.') ||
    part.endsWith(' ') || /[:\0-\x1f\x7f]/.test(part) ||
    /^(?:aux|nul|prn|con|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw unsafe();
  let name = '';
  for (const part of parts) {
    if (name) folders.add(name);
    name += '/' + part.normalize('NFC').toLowerCase();
    if (seen.has(name)) throw unsafe();
  }
  if (folders.has(name)) throw unsafe();
  seen.add(name);
}

/** Hash and extract the same bounded byte snapshot. Check declared
 * limits before reading even the manifest. The ZIP reader also enforces
 * actual sizes and CRCs during decompression. */
export function readVsix(file: string, limits: Limits) {
  try {
    const bytes = readArchive(file);
    const entries = readZipEntries(bytes).filter(entry => entry.name.startsWith(contentPrefix));
    if (entries.length > limits.files)
      throw new ExtensionInstallError('entry-limit-exceeded', 'El VSIX excede el número de entradas permitido.');
    const seen = new Set<string>(), folders = new Set<string>();
    let total = 0, compressed = 0;
    const files: ZipEntry[] = [];
    for (const entry of entries) {
      if (entry.isSymlink) throw unsafe();
      if (entry.isDirectory) continue;
      paths(entry, seen, folders);
      const limit = entry.name === manifestEntry ? Math.min(maxManifest, limits.perFile) : limits.perFile;
      if (entry.size > limit)
        throw new ExtensionInstallError('file-too-large', 'Un archivo del VSIX excede el límite de ' + limit + ' bytes.');
      total += entry.size;
      compressed += entry.compressedSize;
      if (total > limits.total)
        throw new ExtensionInstallError('package-too-large', 'El VSIX supera el límite de ' + limits.total + ' bytes.');
      if (entry.size > 4 * 1024 * 1024 && entry.size > 500 * entry.compressedSize)
        throw new ExtensionInstallError('package-too-large', 'La expansión de una entrada del VSIX es excesiva.');
      files.push(entry);
    }
    if (total > 8 * 1024 * 1024 && total > 500 * compressed)
      throw new ExtensionInstallError('package-too-large', 'La expansión total del VSIX es excesiva.');
    const manifest = files.find(entry => entry.name === manifestEntry);
    if (!manifest) throw new ExtensionInstallError('missing-manifest', 'Falta extension/package.json en el VSIX.');
    const source = manifest.getData(maxManifest);
    return { files, manifest, source, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (error) { throw archiveFailure(error); }
}

export function archiveFailure(error: unknown) {
  return error instanceof ZipError ? new ExtensionInstallError('invalid-archive', error.message) : error;
}
