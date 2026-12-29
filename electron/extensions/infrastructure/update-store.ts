import fs from 'node:fs';
import path from 'node:path';
import type { ExtensionUpdateStore } from '../application/ports/extension-update-store';
import { updateMode, type PendingUpdate, type UpdateSettings } from '../domain/extension-updates';
import { catalogVersion, extensionId, packageSource } from '../domain/catalog';
import { isNewerExtensionVersion } from '../domain/extension-version';

type Config = Record<string, unknown>;
type Options = { directory(): string; read(): Config; write(config: Config): void };
const hex = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const maxBytes = 384 * 1024 * 1024;
const limit = 8;

function pending(value: unknown): PendingUpdate[] {
  const items = new Map<string, PendingUpdate>();
  for (const raw of Array.isArray(value) ? value.slice(0, limit) : []) {
    const source = packageSource(raw?.source);
    if (!source || source.kind !== 'open-vsx' || source.verification !== 'signature') continue;
    const { id, installedVersion, latestVersion, channel, sha256, installedSha256, savedAt } = raw;
    if (!id || extensionId(id) !== id || !catalogVersion(installedVersion) || !catalogVersion(latestVersion) ||
      !isNewerExtensionVersion(latestVersion, installedVersion) || !hex(sha256) || !hex(installedSha256) ||
      !Number.isSafeInteger(savedAt) || (channel !== 'stable' && channel !== 'preview') ||
      (source.preRelease && channel !== 'preview')) continue;
    items.set(id, { id, installedVersion, latestVersion, channel, sha256, installedSha256, savedAt, source });
  }
  return [...items.values()];
}

/** Only file names derived from checked digests may cross the profile
 * boundary. A stale ticket can leave an orphan, never an executable path. */
export class UpdateStore implements ExtensionUpdateStore {
  constructor(private options: Options) {}

  settings(): UpdateSettings {
    const value = this.options.read().extensionUpdates as UpdateSettings;
    return updateMode(value?.mode) && typeof value.paused === 'boolean'
      ? { mode: value.mode, paused: value.paused } : { mode: 'manual', paused: false };
  }

  configure(settings: UpdateSettings) {
    this.options.write({ ...this.options.read(), extensionUpdates: settings });
  }

  pending() { return pending(this.options.read().pendingExtensionUpdates); }

  private directory(create = false) {
    const dir = this.options.directory();
    if (create) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory() ||
        fs.realpathSync(dir) !== path.join(fs.realpathSync(path.dirname(dir)), path.basename(dir)))
      throw new Error('Carpeta de actualizaciones inválida.');
    return dir;
  }

  private basename(entry: PendingUpdate) {
    if (!hex(entry.sha256)) throw new Error('Huella de actualización inválida.');
    return 'forge-update-' + entry.sha256 + '.vsix';
  }

  file(entry: PendingUpdate) {
    const file = path.join(this.directory(), this.basename(entry));
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Actualización inválida.');
    return file;
  }

  async stage(entry: PendingUpdate, file: string, valid: () => boolean) {
    const record = pending([entry])[0];
    if (!record) throw new Error('No se puede preparar una actualización sin firma.');
    const dir = this.directory(true);
    const destination = path.join(dir, this.basename(record));
    const list = this.pending();
    const size = list.reduce((sum, item) => sum + fs.lstatSync(this.file(item)).size, fs.statSync(file).size);
    if (list.length >= limit || size > maxBytes) throw new Error('Se alcanzó el límite de descargas. Reinicia Forge antes de descargar más.');
    await fs.promises.copyFile(file, destination, fs.constants.COPYFILE_EXCL);
    try {
      if (!valid()) { fs.rmSync(destination, { force: true }); return; }
      const config = this.options.read();
      const items = pending(config.pendingExtensionUpdates).filter(item => item.id !== record.id);
      this.options.write({ ...config, pendingExtensionUpdates: [...items, record] });
    } catch (error) {
      fs.rmSync(destination, { force: true });
      throw error;
    }
  }

  discard(entry: PendingUpdate) {
    const config = this.options.read();
    const list = pending(config.pendingExtensionUpdates);
    const keep = list.filter(item => item.id !== entry.id || item.sha256 !== entry.sha256);
    if (keep.length === list.length) return;
    this.options.write({ ...config, pendingExtensionUpdates: keep });
    if (!keep.some(item => item.sha256 === entry.sha256)) {
      try { fs.rmSync(path.join(this.directory(), this.basename(entry)), { force: true }); } catch { /* retry on startup */ }
    }
  }

  sweep() {
    if (!fs.existsSync(this.options.directory())) return;
    const dir = this.directory();
    const keep = new Set(this.pending().map(item => this.basename(item)));
    for (const file of fs.readdirSync(dir)) {
      if (/^forge-update-[a-f0-9]{64}\.vsix$/.test(file) && !keep.has(file))
        fs.rmSync(path.join(dir, file), { force: true });
    }
  }
}
