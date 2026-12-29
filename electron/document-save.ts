import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

export type SaveResult = { saved: true } | { saved: false; disk: string | null };
type Remote = { target: string; path: string };
type Run = (host: string, command: string, input: Buffer) => Promise<Buffer>;

type Conflict<T> = { saved: true } | { saved: false; disk: T | null };

function readBytes(file: string, limit?: number): Buffer | null {
  try {
    if (limit !== undefined) {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > limit) throw new Error('Se requiere un archivo regular de tamaño permitido.');
    }
    return fs.readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function readCurrent(file: string): string | null {
  const bytes = readBytes(file);
  if (!bytes) return null;
  const value = bytes.toString('utf8');
  if (!Buffer.from(value).equals(bytes)) throw new Error('El archivo no contiene texto UTF-8 válido.');
  return value;
}

export function saveDocument(file: string, text: string, expected: string | null): SaveResult {
  return saveRevision(file, text, expected, readCurrent, (left, right) => left === right);
}

export function saveBytes(file: string, bytes: Buffer, expected: Buffer | null, limit: number): Conflict<Buffer> {
  if (bytes.length > limit) throw new Error('El archivo excede el límite de tamaño.');
  return saveRevision(file, bytes, expected, target => readBytes(target, limit), (left, right) => left.equals(right));
}

/** Compare the current file with the revision actually seen by the user.
 * A null expectation is an explicit request to recreate a missing file. */
function saveRevision<T extends string | Buffer>(
  file: string, text: T, expected: T | null, read: (file: string) => T | null, equal: (left: T, right: T) => boolean,
): Conflict<T> {
  const matches = (disk: T | null) => expected === null || disk === null ? disk === expected : equal(disk, expected);
  const disk = read(file);
  if (disk !== null && equal(disk, text)) return { saved: true };
  if (!matches(disk)) return { saved: false, disk };
  if (disk === null) {
    fs.writeFileSync(file, text, { flag: 'wx', encoding: 'utf8' });
    return { saved: true };
  }
  const target = fs.realpathSync(file);
  const stat = fs.statSync(target);
  if (!stat.isFile()) throw new Error('Se esperaba un archivo de texto.');
  fs.accessSync(target, fs.constants.W_OK);
  // Never break hard links or replace an inode belonging to another owner.
  if (stat.nlink > 1 || (process.getuid && process.getuid() !== stat.uid)) {
    fs.writeFileSync(target, text, 'utf8');
    return { saved: true };
  }
  const tmp = path.join(path.dirname(target), '.forge-save-' + randomUUID());
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, text, 'utf8');
      if (process.platform !== 'win32' && fs.fstatSync(fd).gid !== stat.gid) {
        fs.fchownSync(fd, stat.uid, stat.gid);
      }
      fs.fchmodSync(fd, stat.mode & 0o777);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    const latest = read(file);
    if (!matches(latest) || fs.realpathSync(file) !== target) return { saved: false, disk: latest };
    fs.renameSync(tmp, target);
    return { saved: true };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Send both revisions via stdin, never as shell arguments. Compare after
 * transferring the new text, so network latency doesn't hide a remote edit. */
export async function saveRemoteDocument(
  remote: Remote, text: string, expected: string | null,
  run: Run, quote: (s: string) => string,
): Promise<SaveResult> {
  const command = [
    'set -eu',
    'file=' + quote(remote.path),
    'umask 077',
    'tmp=$(mktemp -d)',
    'trap \'rm -rf -- "$tmp"\' EXIT',
    'IFS= read -r old',
    'printf %s "$old" | base64 -d > "$tmp/old"',
    'base64 -d > "$tmp/new"',
    'if [ -f "$file" ]; then',
    '  if cmp -s "$file" "$tmp/new"; then printf saved; exit 0; fi',
    '  if ' + (expected === null ? 'true' : '! cmp -s "$file" "$tmp/old"') + '; then',
    '    printf conflict; cat -- "$file"; exit 0',
    '  fi',
    'elif [ -e "$file" ] || [ -L "$file" ]; then exit 1',
    expected !== null ? 'else printf missing; exit 0' : 'else set -C',
    'fi',
    'cat "$tmp/new" > "$file"',
    'printf saved',
  ].join('\n');
  const input = Buffer.from(Buffer.from(expected ?? '').toString('base64') + '\n' + Buffer.from(text).toString('base64'));
  const result = await run(remote.target, command, input);
  if (result.toString() === 'saved') return { saved: true };
  if (result.toString() === 'missing') return { saved: false, disk: null };
  if (result.subarray(0, 8).toString() === 'conflict') {
    const data = result.subarray(8);
    const disk = data.toString('utf8');
    if (Buffer.from(disk).equals(data)) return { saved: false, disk };
  }
  throw new Error('No se pudo comprobar la versión remota.');
}
