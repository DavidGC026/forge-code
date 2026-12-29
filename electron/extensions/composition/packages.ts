import { loadConfig, saveConfig } from '../../config';
import { SshExecution } from '../infrastructure/hosts/ssh/execution';
import { effectiveActivationEvents } from '../domain/activation-events';
import { dialog, BrowserWindow } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { toLegacySupported } from '../application/declarative-compatibility-analyzer';
import {
  EXTENSION_IPC_PROTOCOL_VERSION,
  type ExtensionListPayload,
  type InstalledExtensionPayload,
  type WorkspaceTrustStatusPayload,
} from '../domain/extension-dto';
import type { InstalledExtensionRecord } from '../domain/extension-manifest';
import { resolveExtensionTrust } from '../domain/workspace-trust';
import type { CatalogChoice } from '../domain/catalog';
import { readProductIcons } from '../infrastructure/product-icon-reader';
import {
  themeReader,
  snippetReader,
  languageReader,
  iconThemeReader,
  grammarReader,
  compatibilityAnalyzer,
  extensionRegistry,
  getExtensionsRoot,
  schemaReader,
  installFromVsix,
  installById,
  safeModeService,
  updates,
  rollback,
} from '../composition/profile';

export function createPackageView(
  getWorkspaceTrustStatus: () => WorkspaceTrustStatusPayload,
  placementFor: SshExecution['placement'],
  forgetPermission: (id: string) => void,
) {
  function entryToPayload(
    entry: InstalledExtensionRecord,
    trustState: 'trusted' | 'restricted' = getWorkspaceTrustStatus().state,
    safeMode = safeModeService.active,
  ): InstalledExtensionPayload {
    const themes = themeReader.read(entry);
    const snippets = snippetReader.read(entry);
    const languages = languageReader.read(entry);
    const iconThemes = iconThemeReader.read(entry);
    const productIcons = readProductIcons(entry);
    const grammars = grammarReader.read(entry);
    const { bindings } = schemaReader.read(entry);
    const compatibility = compatibilityAnalyzer.analyze(entry, {
      themes: themes.length,
      snippets: snippets.length,
      languages: languages.length,
      iconThemes: iconThemes.length,
      productIconThemes: productIcons?.themes.length ?? 0,
      icons: productIcons?.defaults.definitions.length ?? 0,
      // Settings are declared inline in the manifest, so what normalization
      // kept is exactly what the ConfigurationService serves.
      configuration: entry.configuration.length,
      configurationDefaults: Object.keys(entry.configurationDefaults).length,
      commands: entry.commands.length,
      keybindings: entry.keybindings.length,
      grammars: grammars.length,
      semanticTokenScopes: entry.semanticTokenScopes?.length ?? 0,
      menus: entry.menus.length,
      taskDefinitions: entry.taskDefinitions?.length ?? 0,
      problemPatterns: entry.problemPatterns?.length ?? 0,
      problemMatchers: entry.problemMatchers?.length ?? 0,
      debuggers: entry.main ? entry.debuggers?.length ?? 0 : 0,
      customEditors: entry.customEditors?.length ?? 0,
      notebooks: entry.notebooks?.length ?? 0,
      notebookRenderer: entry.notebookRenderer?.length ?? 0,
      jsonValidation: bindings.length,
      authentication: entry.authentication?.length ?? 0,
      views: entry.views?.filter(view => view.type === 'tree').length ?? 0,
      viewsContainers: entry.viewsContainers?.length ?? 0,
    });

    return {
      id: entry.id,
      displayName: entry.displayName,
      publisher: entry.publisher,
      version: entry.version,
      description: entry.description,
      categories: entry.categories || [],
      activationEvents: effectiveActivationEvents(entry),
      extensionKind: entry.extensionKind || [],
      placement: placementFor(entry, trustState, safeMode),
      main: entry.main || null,
      browser: entry.browser || null,
      contributes: entry.contributes || [],
      supported: toLegacySupported(compatibility),
      compatibility,
      enabled: entry.enabled,
      previousVersion: entry.previousVersion?.version ?? null,
      source: entry.source, sha256: entry.sha256, enginesVscode: entry.enginesVscode,
      extensionDependencies: entry.extensionDependencies, extensionPack: entry.extensionPack,
      themes,
      iconThemes, productIcons,
      snippets,
      languages,
      configuration: entry.configuration.map((setting) => ({
        key: setting.key,
        type: setting.type,
        default: setting.default,
        description: setting.description,
        enum: setting.enum,
      })),
      commands: entry.commands,
      keybindings: entry.keybindings,
      grammars,
      ...(!safeMode && bindings.length > 0 && { jsonValidation: bindings }),
      semanticTokenScopes: entry.semanticTokenScopes,
      menus: entry.menus,
      capabilities: entry.capabilities,
      trust: (() => {
        const { activation, restrictedConfigurations } = resolveExtensionTrust(entry, trustState);
        return { activation, restrictedConfigurations };
      })(),
    };
  }

  function listExtensions(): ExtensionListPayload {
    const cfg = loadConfig();
    const workspaceTrust = getWorkspaceTrustStatus();
    const safeMode = safeModeService.active;
    return {
      protocolVersion: EXTENSION_IPC_PROTOCOL_VERSION,
      extensions: extensionRegistry.list().map((entry) => entryToPayload(entry, workspaceTrust.state, safeMode)),
      workspaceTrust,
      activeTheme: typeof cfg.activeTheme === 'string' ? cfg.activeTheme : null,
      activeProductIconTheme: typeof cfg.activeProductIconTheme === 'string' ? cfg.activeProductIconTheme : null,
      activeIconTheme: typeof cfg.activeIconTheme === 'string' ? cfg.activeIconTheme : null,
    };
  }

  function setActiveTheme(themeId: string | null): void {
    const cfg = loadConfig();
    if (themeId) cfg.activeTheme = themeId;
    else delete cfg.activeTheme;
    saveConfig(cfg);
  }

  function setProductIconTheme(id: string | null) {
    const cfg = loadConfig();
    if (id) cfg.activeProductIconTheme = id;
    else delete cfg.activeProductIconTheme;
    saveConfig(cfg);
  }

  function setActiveIconTheme(iconThemeId: string | null): void {
    const cfg = loadConfig();
    if (iconThemeId) cfg.activeIconTheme = iconThemeId;
    else delete cfg.activeIconTheme;
    saveConfig(cfg);
  }

  async function installVsix(
    window: BrowserWindow | null,
  ): Promise<InstalledExtensionPayload | null> {
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, {
      title: 'Instalar extensión desde VSIX',
      properties: ['openFile'],
      filters: [{ name: 'Extensión de VS Code', extensions: ['vsix', 'zip'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return installVsixFromPath(result.filePaths[0]);
  }

  function installVsixFromPath(vsixPath: string): InstalledExtensionPayload {
    const record = installFromVsix.install(vsixPath);
    forgetPermission(record.id);
    updates.inventoryChanged(record.id);
    return entryToPayload(record);
  }

  /** Re-points an installed extension at its retained previous version. */
  function rollbackExtension(id: string): InstalledExtensionPayload {
    const record = rollback.rollback(id);
    forgetPermission(record.id);
    updates.inventoryChanged(record.id);
    return entryToPayload(record);
  }

  async function installFromOpenVsx(extensionId: string, choice?: CatalogChoice,
    changed?: () => void): Promise<InstalledExtensionPayload> {
    const record = await installById.install(extensionId, choice, id => {
      forgetPermission(id);
      updates.inventoryChanged(id);
      changed?.();
    });
    return entryToPayload(record);
  }

  /** Toggles an installed extension without uninstalling it. */
  function setExtensionEnabled(id: string, enabled: boolean): boolean {
    const entry = extensionRegistry.get(id);
    if (!entry || entry.enabled === enabled) return Boolean(entry);
    extensionRegistry.upsert({ ...entry, enabled });
    updates.inventoryChanged(entry.id);
    if (!enabled) forgetPermission(id);
    return true;
  }

  function uninstallExtension(id: string): boolean {
    const entry = extensionRegistry.remove(id);
    if (!entry) return false;
    updates.inventoryChanged(entry.id);
    try {
      // Only delete directories we created under our own extensions root.
      // Installs are versioned (`<root>/<id>/<version>`), so remove the whole
      // per-extension directory; legacy flat installs (`<root>/<id>`) resolve
      // to the same top-level segment.
      const root = getExtensionsRoot();
      const resolved = path.resolve(entry.dir);
      if (resolved.startsWith(root + path.sep)) {
        const topLevel = path.relative(root, resolved).split(path.sep)[0];
        if (topLevel.toLowerCase() === entry.id) fs.rmSync(path.join(root, topLevel), { recursive: true, force: true });
      }
    } catch (err) {
      console.warn('[forge:ext] failed to remove extension dir:', (err as Error).message);
    }
    forgetPermission(id);
    return true;
  }


  return {
    listExtensions,
    setActiveTheme,
    setProductIconTheme,
    setActiveIconTheme,
    installVsix,
    installVsixFromPath,
    rollbackExtension,
    installFromOpenVsx,
    setExtensionEnabled,
    uninstallExtension,
  };
}
