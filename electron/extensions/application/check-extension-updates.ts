import type { ExtensionCatalog } from './ports/extension-catalog';
import type { ExtensionRegistry } from './ports/extension-registry';
import { isNewerExtensionVersion } from '../domain/extension-version';
import { policyFor, type UpdateInfo, type UpdateProblem } from '../domain/extension-updates';

export type ExtensionUpdateInfo = UpdateInfo;
export type UpdateScan = { checked: number; updates: UpdateInfo[]; problems: UpdateProblem[] };

export interface CheckExtensionUpdatesOptions {
  catalog: ExtensionCatalog;
  registry: ExtensionRegistry;
  warn?: (message: string) => void;
}

/** A local VSIX may have a private name or collide with an unrelated
 * public extension. Only query ids with known Open VSX provenance. */
export class CheckExtensionUpdates {
  constructor(private readonly options: CheckExtensionUpdatesOptions) {}

  async check(): Promise<UpdateInfo[]> {
    const { problems, updates } = await this.scan(false);
    for (const { id, message } of problems)
      this.options.warn?.('No se pudo comprobar la actualización de ' + id + '. ' + message);
    return updates;
  }

  async scan(background: boolean, current: () => boolean = () => true): Promise<UpdateScan> {
    const entries = this.options.registry.list().filter(entry => entry.source?.kind === 'open-vsx'
      && (!background || (entry.enabled && !policyFor(entry).paused)));
    const result: UpdateScan = { updates: [], checked: 0, problems: [] };
    let index = 0;
    const worker = async () => {
      while (current() && index < entries.length) {
        const entry = entries[index++];
        const { id, version: installedVersion } = entry;
        try {
          const meta = await this.options.catalog.latestMetadata(id, { channel: policyFor(entry).channel });
          result.checked++;
          if (isNewerExtensionVersion(meta.version, installedVersion))
            result.updates.push({ id, installedVersion, latestVersion: meta.version });
        } catch (err) {
          result.problems.push({ id, message: (err as Error).message });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, entries.length) }, worker));
    result.updates.sort((a, b) => a.id.localeCompare(b.id));
    return result;
  }
}
