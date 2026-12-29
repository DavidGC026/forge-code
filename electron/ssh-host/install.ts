import fs from 'node:fs';
import path from 'node:path';
import { maxFile, maxFiles, maxTotal, packageName } from './wire';

/** Materialise files inside a private mktemp directory. Never run install
 * hooks, unpack links or trust a client-provided destination directory. */
export class RemoteInstall {
  private count = 0;
  private bytes = 0;

  constructor(private root: string) {
    fs.mkdirSync(root, { mode: 0o700 });
  }

  add(value: unknown) {
    const entry = value as { name?: unknown; data?: unknown };
    const name = packageName(entry?.name);
    if (typeof entry.data !== 'string' || ++this.count > maxFiles ||
        entry.data.length > Math.ceil(maxFile / 3) * 4) throw new Error('Paquete SSH inválido.');
    const body = Buffer.from(entry.data, 'base64');
    this.bytes += body.length;
    if (body.length > maxFile || this.bytes > maxTotal || body.toString('base64') !== entry.data)
      throw new Error('Archivo SSH inválido.');
    const file = path.join(this.root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, body, { flag: 'wx', mode: 0o600 });
  }
}
