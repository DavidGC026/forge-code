import type { ExtensionCatalog } from './ports/extension-catalog';
import type { ExtensionRegistry } from './ports/extension-registry';
import type { ExtensionUpdateStore } from './ports/extension-update-store';
import type { CheckExtensionUpdates } from './check-extension-updates';
import type { InstallExtensionFromVsix } from './install-extension-from-vsix';
import type { InstalledExtensionRecord } from '../domain/extension-manifest';
import { checkVscodeEngine } from '../domain/vscode-engine';
import { extensionId } from '../domain/catalog';
import { defaultUpdates, policyFor, readPolicy, updateMode,
  type PendingUpdate, type UpdateInfo, type UpdateRequest, type UpdateSnapshot } from '../domain/extension-updates';

interface Ports {
  registry: ExtensionRegistry; catalog: ExtensionCatalog;
  checker: CheckExtensionUpdates; installer: InstallExtensionFromVsix;
  store: ExtensionUpdateStore; safeMode(): boolean; changed(): void;
  deleteTemp(file: string): void;
  now?(): number;
}

const expiredAfter = 14 * 24 * 60 * 60 * 1000;
const info = ({ id, installedVersion, latestVersion }: UpdateInfo): UpdateInfo => ({ id, installedVersion, latestVersion });
const failure = (message: string) => { throw new Error(message); };
const platform = process.platform + '-' + (process.arch === 'arm' ? 'armhf' : process.arch);

/** Downloading never replaces executable files in use. Only the next
 * cold start, before constructing a host, can apply a prepared update. */
export class ExtensionUpdates {
  private state = defaultUpdates();
  private epoch = 0;
  private checking?: Promise<void>;
  private now: () => number;
  constructor(private ports: Ports) { this.now = ports.now ?? Date.now; }

  snapshot(): UpdateSnapshot {
    const policies = Object.fromEntries(this.ports.registry.list()
      .filter(item => item.source?.kind === 'open-vsx').map(item => [item.id, policyFor(item)]));
    return { ...this.state, ...this.ports.store.settings(), policies, staged: this.ports.store.pending().map(info) };
  }

  private publish() { this.state.revision++; this.ports.changed(); }

  private issue(id: string, message: string) {
    this.state.problems = [...this.state.problems.filter(item => item.id !== id), { id, message }].slice(-100);
  }

  private discard(entry: PendingUpdate) {
    try { this.ports.store.discard(entry); }
    catch { this.issue(entry.id, 'No se pudo descartar la descarga guardada.'); }
  }

  inventoryChanged(id?: string) {
    this.epoch++;
    if (id) {
      this.state.available = this.state.available.filter(entry => entry.id !== id);
      this.state.problems = this.state.problems.filter(entry => entry.id !== id);
    } else {
      this.state.available = [];
      this.state.problems = [];
      this.state.applied = [];
      this.state.checkedAt = null;
      this.state.checkedCount = 0;
    }
    for (const entry of this.ports.store.pending()) if (!id || entry.id === id) this.discard(entry);
    this.publish();
  }

  interrupt() { this.epoch++; }

  async request(input: UpdateRequest) {
    if (input?.action === 'settings') {
      if (!updateMode(input.mode) || typeof input.paused !== 'boolean') throw new Error('Modo de actualización inválido.');
      this.ports.store.configure({ mode: input.mode, paused: input.paused });
      this.epoch++;
      if (input.mode !== 'automatic' || input.paused) for (const entry of this.ports.store.pending()) this.discard(entry);
      this.publish();
    } else if (input?.action === 'policy') {
      const id = extensionId(input.id);
      const entry = id && this.ports.registry.get(id);
      const updatePolicy = readPolicy(input);
      if (!entry || entry.source?.kind !== 'open-vsx' || !updatePolicy)
        throw new Error('Se requiere una extensión de Open VSX y un canal válido.');
      this.ports.registry.upsert({ ...entry, updatePolicy });
      this.inventoryChanged(entry.id);
    } else if (input?.action === 'check') {
      await this.check(false);
    } else throw new Error('Acción de actualización inválida.');
    return this.snapshot();
  }

  private automatic() {
    const { mode, paused } = this.ports.store.settings();
    return mode === 'automatic' && !paused && !this.ports.safeMode();
  }

  private eligible(item: UpdateInfo) {
    const record = this.ports.registry.get(item.id);
    if (!record || record.source?.kind !== 'open-vsx' || !record.sha256 || !record.enabled ||
        record.version !== item.installedVersion || policyFor(record).paused) return null;
    return record;
  }

  // Called exactly once before Forge opens its first window.
  applyOnStartup() {
    const { store, registry, installer } = this.ports;
    if (this.ports.safeMode()) return;
    for (const entry of store.pending()) {
      try {
        const record = this.eligible(entry);
        const age = this.now() - entry.savedAt;
        if (!this.automatic() || !record || record.sha256 !== entry.installedSha256 ||
            ![platform, 'universal', 'web'].includes(entry.source.targetPlatform) ||
            policyFor(record).channel !== entry.channel || age < 0 || age > expiredAfter) continue;
        installer.install(store.file(entry), {
          id: entry.id, version: entry.latestVersion, sha256: entry.sha256, source: entry.source,
          validate: manifest => {
            if (checkVscodeEngine(manifest.enginesVscode) !== 'compatible') failure('API de VS Code incompatible.');
            const present = (id: string) => !!registry.get(id);
            if (!manifest.extensionDependencies.every(present) || !manifest.extensionPack.every(present))
              failure('Se requiere instalar dependencias manualmente.');
          },
        });
        this.state.applied.push(info(entry));
      } catch {
        this.issue(entry.id, 'No se pudo aplicar la descarga. Se conserva la versión instalada.');
      } finally { this.discard(entry); }
    }
    try { store.sweep(); } catch { this.issue('Forge', 'No se pudo limpiar la carpeta de descargas.'); }
    this.publish();
  }

  check(background: boolean): Promise<void> {
    const settings = this.ports.store.settings();
    if (background && (settings.mode === 'manual' || settings.paused || this.ports.safeMode())) return Promise.resolve();
    if (this.checking) return this.checking;
    this.state.checking = true;
    this.publish();
    const epoch = this.epoch;
    const current = () => this.epoch === epoch && (!background || !this.ports.safeMode());
    this.checking = this.scan(background, current).catch(() => {
      if (current()) this.issue('Forge', 'No se pudieron comprobar las actualizaciones.');
    }).finally(() => {
      this.checking = undefined;
      this.state.checking = false;
      this.publish();
    });
    return this.checking;
  }

  private async scan(background: boolean, current: () => boolean) {
    const scan = await this.ports.checker.scan(background, current);
    if (!current()) return;
    this.state.available = scan.updates;
    this.state.checkedCount = scan.checked;
    this.state.checkedAt = this.now();
    this.state.problems = background ? [...this.state.problems, ...scan.problems].slice(-100) : scan.problems.slice(-100);
    this.publish();
    for (const item of scan.updates) {
      if (!current() || !this.automatic()) break;
      const record = this.eligible(item);
      if (!record) continue;
      const previous = this.ports.store.pending().find(p => p.id === item.id);
      if (previous && previous.latestVersion === item.latestVersion && previous.installedSha256 === record.sha256) continue;
      if (previous) this.discard(previous);
      try { await this.prepare(item, record, current); }
      catch (err) {
        const detail = (err as NodeJS.ErrnoException).path ? 'No se pudo guardar la descarga.' : (err as Error).message;
        if (current()) this.issue(item.id, 'Se requiere actualización manual. ' + detail);
      }
      this.publish();
    }
  }

  private async prepare(item: UpdateInfo, record: InstalledExtensionRecord, current: () => boolean) {
    const { catalog, registry, store } = this.ports;
    const { channel } = policyFor(record);
    const valid = () => current() && this.automatic() && this.eligible(item)?.sha256 === record.sha256;
    const meta = await catalog.latestMetadata(item.id, { version: item.latestVersion, channel });
    if (!valid()) return;
    if ([...meta.extensionDependencies, ...meta.extensionPack].some(id => !registry.get(id)))
      return failure('La versión incluye otras extensiones.');
    const { file, source, sha256 } = await catalog.downloadVsix(meta);
    try {
      if (!valid()) return;
      if (source.kind !== 'open-vsx' || source.verification !== 'signature')
        return failure('Falta la firma de Open VSX.');
      await store.stage({ ...info(item), source, sha256, channel, installedSha256: record.sha256!, savedAt: this.now() }, file, valid);
    } finally { this.ports.deleteTemp(file); }
  }
}
