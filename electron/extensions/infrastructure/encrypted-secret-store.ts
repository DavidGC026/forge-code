import fs from 'fs';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import type { SecretRepository } from '../application/extension-secrets';

interface StorageBackend {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend(): string;
  encryptString(plaintext: string): Buffer;
  decryptString(ciphertext: Buffer): string;
}
const linuxStores = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);
const maxFileBytes = 1024 * 1024;

function unavailable(): never {
  throw new Error('El almacén seguro no está disponible.');
}

/** The file name depends only on a main-validated extension id. Both the
 * key names and values are inside an Electron safeStorage envelope. */
export class EncryptedSecretStore implements SecretRepository {
  constructor(
    private readonly root: () => string,
    private readonly storage: StorageBackend,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  private location(owner: string) {
    if (!this.storage.isEncryptionAvailable()) unavailable();
    if (this.platform === 'linux' && !linuxStores.has(this.storage.getSelectedStorageBackend())) unavailable();
    const dir = this.root();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const metadata = fs.lstatSync(dir);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) unavailable();
    if (this.platform !== 'win32' && (metadata.mode & 0o077) !== 0) unavailable();
    return path.join(dir, createHash('sha256').update(owner).digest('hex') + '.bin');
  }

  read(owner: string) {
    const file = this.location(owner);
    const metadata = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!metadata) return new Map<string, string>();
    if (!metadata.isFile() || metadata.nlink !== 1 || metadata.size > maxFileBytes) unavailable();
    const handle = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    let bytes: Buffer;
    try {
      const actual = fs.fstatSync(handle);
      if (!actual.isFile() || actual.ino !== metadata.ino || actual.size > maxFileBytes) unavailable();
      bytes = fs.readFileSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    // Reject a corrupt, obsolete or swapped file before any mutation.
    const raw = JSON.parse(this.storage.decryptString(bytes));
    if (raw?.v !== 1 || raw.owner !== owner || !Array.isArray(raw.entries)) unavailable();
    const map = new Map<string, string>();
    for (const entry of raw.entries) {
      if (!Array.isArray(entry) || entry.length !== 2 ||
          typeof entry[0] !== 'string' || typeof entry[1] !== 'string' || map.has(entry[0])) unavailable();
      map.set(entry[0], entry[1]);
    }
    return map;
  }

  write(owner: string, values: ReadonlyMap<string, string>) {
    const file = this.location(owner);
    if (!values.size) {
      try { fs.unlinkSync(file); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      return;
    }
    const json = JSON.stringify({ v: 1, owner, entries: Array.from(values) });
    if (Buffer.byteLength(json) > maxFileBytes - 4096 || values.size > 1024) unavailable();
    const ciphertext = this.storage.encryptString(json);
    if (!ciphertext.length || ciphertext.length > maxFileBytes) unavailable();
    const temp = file + '.' + randomUUID() + '.tmp';
    const handle = fs.openSync(temp, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(handle, ciphertext);
        fs.fsyncSync(handle);
      } finally {
        fs.closeSync(handle);
      }
      fs.renameSync(temp, file);
    } catch (error) {
      try { fs.unlinkSync(temp); } catch { /* nothing to clean up */ }
      throw error;
    }
  }
}
