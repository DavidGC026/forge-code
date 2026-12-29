import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

type Config = Record<string, unknown>;

/** The editor and extension registry share one JSON document. Empty UI
 * defaults must never authorize replacing a damaged file or sweeping
 * packages whose records could not be read. */
export class ProfileConfig {
  constructor(private filename: () => string) {}

  private readFile(): Config {
    let source: string;
    try { source = fs.readFileSync(this.filename(), 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
    const parsed = JSON.parse(source);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('Perfil inválido.');
    return parsed;
  }

  read = (): Config => {
    try { return this.readFile(); } catch { return {}; }
  };

  hasInventory(records: readonly { id: string }[]) {
    try {
      const inventory = this.readFile().extensions;
      if (!inventory || Array.isArray(inventory) || typeof inventory !== 'object') return false;
      const ids = new Set(records.map(entry => entry.id));
      const keys = Object.keys(inventory);
      return ids.size === keys.length && keys.every(key => ids.has(key.toLowerCase()));
    } catch { return false; }
  }

  write = (config: Config) => {
    try { this.readFile(); }
    catch { throw new Error('Forge no pudo leer ' + path.basename(this.filename()) + '. Se conservó el archivo original.'); }
    const file = this.filename();
    const tmp = file + '.tmp-' + crypto.randomUUID();
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(fd, JSON.stringify(config, null, 2), 'utf8');
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } catch (error) {
      try { fs.unlinkSync(tmp); } catch { /* preserve the write failure */ }
      throw error;
    }
  };
}
