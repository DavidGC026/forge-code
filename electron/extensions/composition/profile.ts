import { loadConfig, saveConfig, profileConfig } from '../../config';
import { bindUpdates } from '../ipc/updates';
import { UpdateStore } from '../infrastructure/update-store';
import { JsonSchemas } from '../infrastructure/json-schemas';
import { app } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import type { ExtensionRegistry } from '../application/ports/extension-registry';
import type { ManifestReader } from '../application/ports/manifest-reader';
import type {
  GrammarContributionReader,
  IconThemeContributionReader,
  LanguageContributionReader,
  SnippetContributionReader,
  ThemeContributionReader,
} from '../application/ports/contribution-readers';
import type { ExtensionCompatibilityAnalyzer } from '../application/ports/extension-compatibility-analyzer';
import { DeclarativeCompatibilityAnalyzer } from '../application/declarative-compatibility-analyzer';
import { SafeModeService, SafeModeError } from '../application/safe-mode-service';
import { ForgeSafeModeStore } from '../infrastructure/forge-safe-mode-store';
import type { SafeModeStatus } from '../domain/safe-mode';
import { CheckExtensionUpdates, type ExtensionUpdateInfo } from '../application/check-extension-updates';
import { InstallExtensionById } from '../application/install-extension-by-id';
import { InstallExtensionFromVsix } from '../application/install-extension-from-vsix';
import { RollbackExtension } from '../application/rollback-extension';
import { localizeManifest } from '../infrastructure/manifest-localization';
import { catalogFetch } from '../infrastructure/open-vsx/electron-fetch';
import { OpenVsxCatalog } from '../infrastructure/open-vsx-catalog';
import { VsixPackageStore } from '../infrastructure/vsix-package-store';
import { FileGrammarContributionReader } from '../infrastructure/grammar-contribution-reader';
import { FileIconThemeContributionReader } from '../infrastructure/icon-theme-contribution-reader';
import { InstalledContributions } from '../infrastructure/installed-contributions';
import { JsonExtensionRegistry } from '../infrastructure/json-extension-registry';
import { FileLanguageContributionReader } from '../infrastructure/language-contribution-reader';
import { FileSnippetContributionReader } from '../infrastructure/snippet-contribution-reader';
import { defaultTheme, kindForTheme, type ThemeState } from '../domain/color-theme';
import { FileThemeContributionReader, toMonacoThemeId } from '../infrastructure/theme-contribution-reader';
import { VscodeManifestReader } from '../infrastructure/vscode-manifest-reader';

const manifestReader: ManifestReader = new VscodeManifestReader();
export const themeReader: ThemeContributionReader = new FileThemeContributionReader();
export const snippetReader: SnippetContributionReader = new FileSnippetContributionReader();
export const languageReader: LanguageContributionReader = new FileLanguageContributionReader();
export const iconThemeReader: IconThemeContributionReader = new FileIconThemeContributionReader();
export const grammarReader: GrammarContributionReader = new FileGrammarContributionReader();
export const compatibilityAnalyzer: ExtensionCompatibilityAnalyzer = new DeclarativeCompatibilityAnalyzer();

export const extensionRegistry: ExtensionRegistry = new JsonExtensionRegistry({
  readConfig: loadConfig,
  writeConfig: saveConfig,
  contributions: new InstalledContributions(getExtensionsRoot, manifestReader),
});

export function getExtensionsRoot(): string {
  return path.join(app.getPath('userData'), 'extensions');
}

// ── Install / list / uninstall ──────────────────────────────────────────

export const schemaReader = new JsonSchemas();
export const jsonResources = () => safeModeService.active ? [] : schemaReader.resources(extensionRegistry.list());

export function selectedColorTheme(): ThemeState {
  const id = loadConfig().activeTheme;
  if (!id || typeof id !== 'string') return defaultTheme;
  const entry = extensionRegistry.list().find(owner => owner.enabled &&
    owner.themes.some(theme => toMonacoThemeId(owner.id, theme.originalLabel ?? theme.label) === id));
  const theme = entry && themeReader.read(entry).find(theme => theme.id === id);
  return theme ? { id, kind: kindForTheme(theme) } : defaultTheme;
}

const packageStore = new VsixPackageStore({
  rootDir: getExtensionsRoot,
  manifestReader,
});

export const installFromVsix = new InstallExtensionFromVsix({
  packageStore,
  registry: extensionRegistry,
});

const catalog = new OpenVsxCatalog({
  tempDir: () => app.getPath('temp'),
  fetchImpl: catalogFetch,
});

export const installById = new InstallExtensionById({
  catalog,
  installer: installFromVsix,
  registry: extensionRegistry,
  deleteTempFile: (filePath) => fs.rmSync(filePath, { force: true }),
});

const updateChecker = new CheckExtensionUpdates({
  catalog,
  registry: extensionRegistry,
});


// Safe Mode lives next to trust: both decide what may run before anything
// runs. It is the way out of a crash loop, so it is resolved entirely on
// this side — the host simply finds nothing to load.
export const safeModeService = new SafeModeService({
  store: new ForgeSafeModeStore({ readConfig: loadConfig, writeConfig: saveConfig }),
  argv: () => process.argv,
});

export const updateBridge = bindUpdates({
  registry: extensionRegistry, installer: installFromVsix, catalog, checker: updateChecker,
  safeMode: () => safeModeService.active,
  store: new UpdateStore({ read: loadConfig, write: saveConfig,
    directory: () => path.join(app.getPath('userData'), 'pending-extension-updates') }),
  deleteTemp: file => fs.rmSync(file, { force: true }),
});
export const updates = updateBridge.updates;

export function applyPendingUpdates() {
  try {
    if (profileConfig.hasInventory(extensionRegistry.list())) updates.applyOnStartup();
  } catch { console.warn('[forge:ext] Se omitió la instalación de actualizaciones pendientes.'); }
}

export function getSafeModeStatus(): SafeModeStatus {
  return safeModeService.status();
}

export function setProfileSafeMode(enabled: boolean, reason?: string): SafeModeStatus {
  const status = safeModeService.set(enabled, reason);
  if (status.active) updates.interrupt();
  return status;
}

export function onSafeModeChanged(listener: (status: SafeModeStatus) => void): () => void {
  return safeModeService.onDidChange(listener);
}

export { SafeModeError };
export const rollback = new RollbackExtension({
  packageStore,
  registry: extensionRegistry,
  manifestReader,
  localize: localizeManifest,
  readManifestSource: (dir) => fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'),
});

/** Installed extensions with a newer version published in the catalog. */
export function checkExtensionUpdates(): Promise<ExtensionUpdateInfo[]> {
  return updateChecker.check();
}
/**
 * Startup inventory: removes abandoned staging and orphan directories a
 * post-commit failure could have left in the store.
 */
export function sweepExtensionStore(): void {
  try {
    const records = extensionRegistry.list();
    if (!profileConfig.hasInventory(records)) return;
    for (const removed of packageStore.sweep(records)) {
      console.warn('[forge:ext] swept orphan store entry:', removed);
    }
  } catch (err) {
    console.warn('[forge:ext] store sweep failed:', (err as Error).message);
  }
}

// ── Open VSX (`ext install publisher.name`) ─────────────────────────────
// Open VSX (open-vsx.org) is the vendor-neutral extension registry used by
// VSCode forks — the Microsoft marketplace is licensed for MS products only.

export const catalogVersions = (id: string) => catalog.versions(id);

export const searchOpenVsx = (query: string, size?: number, offset?: number) => catalog.search(query, size, offset);
export const getOpenVsxDetail = (id: string, version?: string) => catalog.detail(id, version);
