import * as fs from 'fs';
import { randomUUID } from 'crypto';
import * as path from 'path';
import type { ConfigurationScopeStore } from '../application/ports/user-configuration-store';

export interface ForgeWorkspaceSettingsStoreOptions {
  /** Root of the open local workspace. */
  workspaceDir: string;
  /** Diagnostics sink; defaults to console.warn. */
  warn?: (message: string) => void;
}

/**
 * Workspace-scope settings persisted in `<workspace>/.forge/settings.json`
 * (the same per-project folder the agent already uses). Reads tolerate a
 * missing or corrupt file — workspace settings must never block startup —
 * and writes are atomic (tmp + rename), matching forge-config.json.
 */
export class ForgeWorkspaceSettingsStore implements ConfigurationScopeStore {
  private readonly warn: (message: string) => void;

  constructor(private readonly options: ForgeWorkspaceSettingsStoreOptions) {
    this.warn = options.warn ?? ((message) => console.warn('[forge:config]', message));
  }

  private settingsPath(): string {
    return path.join(this.options.workspaceDir, '.forge', 'settings.json');
  }

  private load(): Record<string, unknown> {
    const file = this.settingsPath();
    const parent = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false });
    if (!parent) return {};
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('.forge debe ser un directorio local.');
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return {};
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('settings.json debe ser un archivo regular.');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('settings.json debe contener un objeto JSON.');
    }
    return parsed;
  }

  read(): Record<string, unknown> {
    try {
      return this.load();
    } catch (err) {
      this.warn(`no se pudo leer .forge/settings.json: ${(err as Error).message}`);
      return {};
    }
  }

  write(values: Record<string, unknown>): void {
    const settingsPath = this.settingsPath();
    // Never replace a file we were unable to read or follow a linked .forge.
    this.load();
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    const tmpPath = `${settingsPath}.tmp-${randomUUID()}`;
    const fd = fs.openSync(tmpPath, 'wx', 0o600);
    try {
      try { fs.writeFileSync(fd, `${JSON.stringify(values, null, 2)}\n`, 'utf-8'); }
      finally { fs.closeSync(fd); }
      fs.renameSync(tmpPath, settingsPath);
    } catch (err) {
      fs.rmSync(tmpPath, { force: true });
      throw err;
    }
  }
}
