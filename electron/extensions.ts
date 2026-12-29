import { virtualDocuments } from './extensions/ipc/virtual-documents';
import { customResource, type VirtualUpdate } from './extensions/domain/virtual-documents';
// Composition root for installation, contributions and isolated extension hosts.
import { SshExecution } from './extensions/infrastructure/hosts/ssh/execution';
import { webWorkerHost } from './extensions/infrastructure/hosts/web-worker';
import { RemotePermissions } from './extensions/application/remote-permissions';
import { HostSession } from './extensions/application/host-session';
import { effectiveActivationEvents } from './extensions/domain/activation-events';
import type { EditorRequests } from './extensions/ipc/editor-requests';
import { LanguageBridge } from './extensions/ipc/language-bridge';
import type { ProviderChange } from './extensions/domain/providers';
import { EditorOverlays } from './extensions/ipc/editor-overlays';
import { DesktopFeatures } from './extensions/ipc/desktop-features';
import { TreeBridge } from './extensions/ipc/trees';
import type { TreeChange, HostTreeReveal } from './extensions/domain/trees';
import { WorkbenchUiBridge } from './extensions/ipc/workbench-ui';
import { UI_TIMEOUT } from './extensions/domain/workbench-ui';
import { app, dialog, net, BrowserWindow, safeStorage } from 'electron';
import { ExtensionSecrets } from './extensions/application/extension-secrets';
import { EncryptedSecretStore } from './extensions/infrastructure/encrypted-secret-store';
import * as path from 'path';
import * as fs from 'fs';
import type { ExtensionRegistry } from './extensions/application/ports/extension-registry';
import type { ManifestReader } from './extensions/application/ports/manifest-reader';
import type {
  GrammarContributionReader,
  IconThemeContributionReader,
  LanguageContributionReader,
  SnippetContributionReader,
  ThemeContributionReader,
} from './extensions/application/ports/contribution-readers';
import type { ExtensionCompatibilityAnalyzer } from './extensions/application/ports/extension-compatibility-analyzer';
import {
  DeclarativeCompatibilityAnalyzer,
  toLegacySupported,
} from './extensions/application/declarative-compatibility-analyzer';
import {
  EXTENSION_IPC_PROTOCOL_VERSION,
  type ExtensionListPayload,
  type InstalledExtensionPayload,
  type MarketplaceExtensionDetailPayload,
  type MarketplaceExtensionPayload,
  type MarketplaceSearchPayload,
  type WorkspaceTrustStatusPayload,
} from './extensions/domain/extension-dto';
import { RoutedExtensionHost } from './extensions/infrastructure/hosts/routed-host';
import { executable } from './extensions/domain/host-placement';
import type { InstalledExtensionRecord } from './extensions/domain/extension-manifest';
import { FORGE_VSCODE_API_VERSION } from './extensions/domain/vscode-engine';
import {
  isRemoteWorkspaceUri,
  resolveExtensionTrust,
} from './extensions/domain/workspace-trust';
import {
  createUtilityProcessLauncher,
} from './extensions/infrastructure/hosts/utility-process-host';
import type {
  ExtensionHostDescriptor,
  ExtensionHostEvent,
  ExtensionHostState,
} from './extensions/application/ports/extension-host';
import {
  ExtensionCommandDispatcher,
  type CommandRegistration,
} from './extensions/application/extension-command-dispatcher';
import {
  ExtensionActivationService,
  type ActivationFailure,
  type ActivationMetric,
} from './extensions/application/extension-activation-service';
import { scanWorkspaceForPatterns } from './extensions/infrastructure/workspace-scanner';
import {
  SafeModeService,
  SafeModeError,
} from './extensions/application/safe-mode-service';
import { ForgeSafeModeStore } from './extensions/infrastructure/forge-safe-mode-store';
import type { SafeModeStatus } from './extensions/domain/safe-mode';
import { RpcError } from './extensions/domain/rpc-protocol';
import {
  ExtensionFileSystem,
  ExtensionFileSystemError,
} from './extensions/application/extension-file-system';
import {
  NodeExtensionFileSystem,
  type RemoteFileSystemBridge,
} from './extensions/infrastructure/node-extension-file-system';
import {
  DocumentMirror,
  parseDocumentSyncEvent,
  type DocumentSyncEvent,
} from './extensions/application/document-mirror';
import { WorkspaceEditService } from './extensions/application/workspace-edit-service';
import { WorkspaceFilesService } from './extensions/application/workspace-files-service';
import {
  WorkspaceTrustService,
  WorkspaceTrustError,
} from './extensions/application/workspace-trust-service';
import { ForgeWorkspaceTrustStore } from './extensions/infrastructure/forge-workspace-trust-store';
import {
  CheckExtensionUpdates,
  type ExtensionUpdateInfo,
} from './extensions/application/check-extension-updates';
import { hostSettings, writeHostSetting } from './extensions/application/host-configuration';
import {
  ConfigurationService,
  type ConfigurationInspection,
  type WritableConfigurationScope,
} from './extensions/application/configuration-service';
import { ForgeWorkspaceSettingsStore } from './extensions/infrastructure/forge-workspace-settings-store';
import { InstallExtensionById } from './extensions/application/install-extension-by-id';
import { InstallExtensionFromVsix } from './extensions/application/install-extension-from-vsix';
import { RollbackExtension } from './extensions/application/rollback-extension';
import { OpenVsxCatalog } from './extensions/infrastructure/open-vsx-catalog';
import { VsixPackageStore } from './extensions/infrastructure/vsix-package-store';
import { FileGrammarContributionReader } from './extensions/infrastructure/grammar-contribution-reader';
import { readProductIcons } from './extensions/infrastructure/product-icon-reader';
import { FileIconThemeContributionReader } from './extensions/infrastructure/icon-theme-contribution-reader';
import { InstalledContributions } from './extensions/infrastructure/installed-contributions';
import { JsonExtensionRegistry } from './extensions/infrastructure/json-extension-registry';
import { FileLanguageContributionReader } from './extensions/infrastructure/language-contribution-reader';
import { FileSnippetContributionReader } from './extensions/infrastructure/snippet-contribution-reader';
import { defaultTheme, kindForTheme, type ThemeState } from './extensions/domain/color-theme';
import { FileThemeContributionReader, toMonacoThemeId } from './extensions/infrastructure/theme-contribution-reader';
import { VscodeManifestReader } from './extensions/infrastructure/vscode-manifest-reader';

const manifestReader: ManifestReader = new VscodeManifestReader();
const themeReader: ThemeContributionReader = new FileThemeContributionReader();
const snippetReader: SnippetContributionReader = new FileSnippetContributionReader();
const languageReader: LanguageContributionReader = new FileLanguageContributionReader();
const iconThemeReader: IconThemeContributionReader = new FileIconThemeContributionReader();
const grammarReader: GrammarContributionReader = new FileGrammarContributionReader();
const compatibilityAnalyzer: ExtensionCompatibilityAnalyzer = new DeclarativeCompatibilityAnalyzer();

// ── Config helpers (same forge-config.json as the rest of main.ts) ─────

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'forge-config.json');
}

function loadConfig(): Record<string, unknown> {
  try {
    const parsed = JSON.parse(fs.readFileSync(getConfigPath(), 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveConfig(config: Record<string, unknown>): void {
  try {
    // Atomic replace: a crash mid-write must never leave a truncated
    // forge-config.json behind (it holds the extension registry).
    const configPath = getConfigPath();
    const tmpPath = `${configPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf-8');
    fs.renameSync(tmpPath, configPath);
  } catch (err) {
    console.warn('[forge:ext] failed to write config:', (err as Error).message);
  }
}

const extensionRegistry: ExtensionRegistry = new JsonExtensionRegistry({
  readConfig: loadConfig,
  writeConfig: saveConfig,
  contributions: new InstalledContributions(getExtensionsRoot, manifestReader),
});

function getExtensionsRoot(): string {
  return path.join(app.getPath('userData'), 'extensions');
}

// ── Install / list / uninstall ──────────────────────────────────────────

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
    semanticTokenScopes: entry.semanticTokenScopes,
    menus: entry.menus,
    capabilities: entry.capabilities,
    trust: (() => {
      const { activation, restrictedConfigurations } = resolveExtensionTrust(entry, trustState);
      return { activation, restrictedConfigurations };
    })(),
  };
}

export function listExtensions(): ExtensionListPayload {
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

function selectedColorTheme(): ThemeState {
  const id = loadConfig().activeTheme;
  if (!id || typeof id !== 'string') return defaultTheme;
  const entry = extensionRegistry.list().find(owner => owner.enabled &&
    owner.themes.some(theme => toMonacoThemeId(owner.id, theme.label) === id));
  const theme = entry && themeReader.read(entry).find(theme => theme.id === id);
  return theme ? { id, kind: kindForTheme(theme) } : defaultTheme;
}

function updateHostTheme() {
  if (!hostSession.current || extensionHost.state.status !== 'running') return;
  void extensionHost.request('window.theme', selectedColorTheme()).catch(() => undefined);
}

export function setActiveTheme(themeId: string | null): void {
  const cfg = loadConfig();
  if (themeId) cfg.activeTheme = themeId;
  else delete cfg.activeTheme;
  saveConfig(cfg);
  updateHostTheme();
}

export function setProductIconTheme(id: string | null) {
  const cfg = loadConfig();
  if (id) cfg.activeProductIconTheme = id;
  else delete cfg.activeProductIconTheme;
  saveConfig(cfg);
}

export function setActiveIconTheme(iconThemeId: string | null): void {
  const cfg = loadConfig();
  if (iconThemeId) cfg.activeIconTheme = iconThemeId;
  else delete cfg.activeIconTheme;
  saveConfig(cfg);
}

export async function installVsix(
  window: BrowserWindow | null,
): Promise<InstalledExtensionPayload | null> {
  if (!window) return null;
  const result = await dialog.showOpenDialog(window, {
    title: 'Install extension from VSIX',
    properties: ['openFile'],
    filters: [{ name: 'VSCode Extension', extensions: ['vsix', 'zip'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return installVsixFromPath(result.filePaths[0]);
}

const packageStore = new VsixPackageStore({
  rootDir: getExtensionsRoot,
  manifestReader,
});

const installFromVsix = new InstallExtensionFromVsix({
  packageStore,
  registry: extensionRegistry,
});

const catalog = new OpenVsxCatalog({
  tempDir: () => app.getPath('temp'),
  fetchImpl: net.fetch,
});

const installById = new InstallExtensionById({
  catalog,
  installer: installFromVsix,
  registry: extensionRegistry,
  deleteTempFile: (filePath) => fs.rmSync(filePath, { force: true }),
});

const updateChecker = new CheckExtensionUpdates({
  catalog,
  registry: extensionRegistry,
});

// Main owns which workspace is open; the facade only needs a provider that
// yields it verbatim — a local path, a remote URI, or null. Trust cares
// about remote workspaces (session-specific decisions), so the raw value is
// what crosses the boundary and the local-only view is derived here.
let workspaceProvider: () => string | null = () => null;

/** Wires the active-workspace provider; called once from main. */
export function configureExtensionWorkspace(provider: () => string | null): void {
  workspaceProvider = provider;
}

function localWorkspaceDir(): string | null {
  const workspace = workspaceProvider();
  return workspace && !isRemoteWorkspaceUri(workspace) ? workspace : null;
}

// User-scope setting values live under their own forge-config.json key so
// they survive uninstall/reinstall of the extension that declares them.
const configurationService = new ConfigurationService({
  records: () => extensionRegistry.list(),
  workspaceStore: () => {
    const dir = localWorkspaceDir();
    return dir ? new ForgeWorkspaceSettingsStore({ workspaceDir: dir }) : null;
  },
  userStore: {
    read: () => {
      const raw = loadConfig().extensionSettings;
      return raw && typeof raw === 'object' && !Array.isArray(raw)
        ? raw as Record<string, unknown>
        : {};
    },
    write: (values) => {
      const cfg = loadConfig();
      cfg.extensionSettings = values;
      saveConfig(cfg);
    },
  },
});

// Trust decisions live under their own forge-config.json key: they are a
// property of the workspace, not of any installed extension.
const remotePermissions = new RemotePermissions();
const workspaceTrustService = new WorkspaceTrustService({
  remote: remotePermissions,
  store: new ForgeWorkspaceTrustStore({ readConfig: loadConfig, writeConfig: saveConfig }),
  workspace: () => workspaceProvider(),
});

// Safe Mode lives next to trust: both decide what may run before anything
// runs. It is the way out of a crash loop, so it is resolved entirely on
// this side — the host simply finds nothing to load.
const safeModeService = new SafeModeService({
  store: new ForgeSafeModeStore({ readConfig: loadConfig, writeConfig: saveConfig }),
  argv: () => process.argv,
});

export function getSafeModeStatus(): SafeModeStatus {
  return safeModeService.status();
}

/** Enters or leaves Safe Mode and syncs the host. Resolves with the new
 *  status; throws `SafeModeError` when the command line holds it on. */
export async function setSafeMode(enabled: boolean, reason?: string): Promise<SafeModeStatus> {
  const status = safeModeService.set(enabled, reason);
  if (status.active) remotePermissions.clear();
  await syncExtensionHost(enabled ? 'modo seguro activado' : 'modo seguro desactivado');
  return status;
}

export function onSafeModeChanged(listener: (status: SafeModeStatus) => void): () => void {
  return safeModeService.onDidChange(listener);
}

export { SafeModeError };

/** Trust of the open workspace, for IPC and the extension payloads. */
export function getWorkspaceTrustStatus(): WorkspaceTrustStatusPayload {
  return workspaceTrustService.status();
}

/** Records the user's decision for the open workspace. Throws
 *  `WorkspaceTrustError` when the workspace cannot hold one (none open, or
 *  a malformed remote URI). */
export function setWorkspaceTrusted(trusted: boolean): WorkspaceTrustStatusPayload {
  return trusted ? workspaceTrustService.grant() : workspaceTrustService.revoke();
}

/** Notifies after every trust decision. Returns the unsubscribe. */
export function onWorkspaceTrustChanged(
  listener: (status: WorkspaceTrustStatusPayload) => void,
): () => void {
  return workspaceTrustService.onDidChange(listener);
}

export { WorkspaceTrustError };

const rollback = new RollbackExtension({
  packageStore,
  registry: extensionRegistry,
  manifestReader,
  readManifestSource: (dir) => fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'),
});

export function installVsixFromPath(vsixPath: string): InstalledExtensionPayload {
  const record = installFromVsix.install(vsixPath);
  remotePermissions.forget(record.id);
  return entryToPayload(record);
}

/** Re-points an installed extension at its retained previous version. */
export function rollbackExtension(id: string): InstalledExtensionPayload {
  const record = rollback.rollback(id);
  remotePermissions.forget(record.id);
  return entryToPayload(record);
}

/** Installed extensions with a newer version published in the catalog. */
export function checkExtensionUpdates(): Promise<ExtensionUpdateInfo[]> {
  return updateChecker.check();
}

/** Every setting contributed by installed extensions, fully resolved. */
export function listConfiguration(): ConfigurationInspection[] {
  return configurationService.inspectAll();
}

/** Writes (`undefined` clears) a setting value in the given scope. */
export function setConfigurationValue(
  key: string,
  value: unknown,
  scope: WritableConfigurationScope = 'user',
): void {
  configurationService.setValue(key, value, scope);
}

/** Notifies after every configuration write. Returns the unsubscribe. */
export function onExtensionConfigurationChanged(
  listener: (key: string) => void,
): () => void {
  return configurationService.onDidChange(listener);
}

/**
 * Startup inventory: removes abandoned staging and orphan directories a
 * post-commit failure could have left in the store.
 */
export function sweepExtensionStore(): void {
  try {
    for (const removed of packageStore.sweep(extensionRegistry.list())) {
      console.warn('[forge:ext] swept orphan store entry:', removed);
    }
  } catch (err) {
    console.warn('[forge:ext] store sweep failed:', (err as Error).message);
  }
}

// ── Open VSX (`ext install publisher.name`) ─────────────────────────────
// Open VSX (open-vsx.org) is the vendor-neutral extension registry used by
// VSCode forks — the Microsoft marketplace is licensed for MS products only.

export async function installFromOpenVsx(extensionId: string): Promise<InstalledExtensionPayload> {
  const record = await installById.install(extensionId);
  remotePermissions.forget(record.id);
  return entryToPayload(record);
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeMarketplaceExtension(raw: any): MarketplaceExtensionPayload | null {
  const namespace = typeof raw?.namespace === 'string' ? raw.namespace : '';
  const name = typeof raw?.name === 'string' ? raw.name : '';
  if (!namespace || !name) return null;

  return {
    id: `${namespace}.${name}`.toLowerCase(),
    namespace,
    name,
    displayName:
      typeof raw.displayName === 'string' && raw.displayName.trim()
        ? raw.displayName
        : name,
    description: typeof raw.description === 'string' ? raw.description : '',
    version: typeof raw.version === 'string' ? raw.version : '',
    iconUrl: typeof raw?.files?.icon === 'string' ? raw.files.icon : null,
    downloadCount: asNumber(raw.downloadCount),
    averageRating:
      typeof raw.averageRating === 'number' && Number.isFinite(raw.averageRating)
        ? raw.averageRating
        : null,
    reviewCount: asNumber(raw.reviewCount),
    verified: Boolean(raw.verified),
    deprecated: Boolean(raw.deprecated),
    lastUpdated: typeof raw.timestamp === 'string' ? raw.timestamp : null,
  };
}

export async function searchOpenVsx(
  query: string,
  size = 20,
): Promise<MarketplaceSearchPayload> {
  const cleanQuery = query.trim();
  const safeSize = Math.max(1, Math.min(50, Math.round(size)));
  const url = new URL('https://open-vsx.org/api/-/search');
  if (cleanQuery) url.searchParams.set('query', cleanQuery);
  url.searchParams.set('size', String(safeSize));
  url.searchParams.set('sortBy', 'relevance');
  url.searchParams.set('sortOrder', 'desc');

  const res = await net.fetch(url.toString());
  if (!res.ok) {
    throw new Error(`Open VSX respondió ${res.status} al buscar extensiones.`);
  }

  const data: any = await res.json();
  const extensions = Array.isArray(data?.extensions)
    ? data.extensions
        .map(normalizeMarketplaceExtension)
        .filter((ext: MarketplaceExtensionPayload | null): ext is MarketplaceExtensionPayload =>
          Boolean(ext),
        )
    : [];

  return {
    total: asNumber(data?.totalSize, extensions.length),
    extensions,
  };
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

// Full metadata + README for the extension-detail page shown in the editor
// area. README download is capped so a pathological package can't balloon
// the renderer payload.
const README_MAX_BYTES = 512 * 1024;

export async function getOpenVsxDetail(
  extensionId: string,
): Promise<MarketplaceExtensionDetailPayload> {
  const match = extensionId.trim().match(/^([A-Za-z0-9][\w.-]*)\.([A-Za-z0-9][\w-]*)$/);
  if (!match) {
    throw new Error(`Identificador inválido: "${extensionId}". Usa el formato publisher.nombre.`);
  }
  const [, namespace, name] = match;

  const res = await net.fetch(
    `https://open-vsx.org/api/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/latest`,
  );
  if (res.status === 404) {
    throw new Error(`No se encontró "${namespace}.${name}" en Open VSX (open-vsx.org).`);
  }
  if (!res.ok) {
    throw new Error(`Open VSX respondió ${res.status} al obtener "${namespace}.${name}".`);
  }
  const meta: any = await res.json();

  let readme: string | null = null;
  const readmeUrl = asOptionalString(meta?.files?.readme);
  if (readmeUrl) {
    try {
      const readmeRes = await net.fetch(readmeUrl);
      if (readmeRes.ok) {
        readme = (await readmeRes.text()).slice(0, README_MAX_BYTES);
      }
    } catch {
      /* README is optional — the page still renders without it */
    }
  }

  const engines: Record<string, string> = {};
  if (meta?.engines && typeof meta.engines === 'object') {
    for (const [key, value] of Object.entries(meta.engines)) {
      if (typeof value === 'string') engines[key] = value;
    }
  }

  return {
    id: `${namespace}.${name}`.toLowerCase(),
    namespace,
    name,
    displayName: asOptionalString(meta?.displayName) ?? name,
    description: typeof meta?.description === 'string' ? meta.description : '',
    version: typeof meta?.version === 'string' ? meta.version : '',
    iconUrl: asOptionalString(meta?.files?.icon),
    downloadCount: asNumber(meta?.downloadCount),
    averageRating:
      typeof meta?.averageRating === 'number' && Number.isFinite(meta.averageRating)
        ? meta.averageRating
        : null,
    reviewCount: asNumber(meta?.reviewCount),
    verified: Boolean(meta?.verified),
    deprecated: Boolean(meta?.deprecated),
    lastUpdated: asOptionalString(meta?.timestamp),
    readme,
    categories: asStringArray(meta?.categories),
    tags: asStringArray(meta?.tags).filter((t) => !t.startsWith('__')),
    license: asOptionalString(meta?.license),
    homepage: asOptionalString(meta?.homepage),
    repository: asOptionalString(meta?.repository),
    bugs: asOptionalString(meta?.bugs),
    engines,
    preRelease: Boolean(meta?.preRelease),
    publishedBy: asOptionalString(meta?.publishedBy?.loginName),
  };
}

/** Toggles an installed extension without uninstalling it. */
export function setExtensionEnabled(id: string, enabled: boolean): boolean {
  const entry = extensionRegistry.get(id);
  if (!entry || entry.enabled === enabled) return Boolean(entry);
  if (!enabled) remotePermissions.forget(id);
  extensionRegistry.upsert({ ...entry, enabled });
  return true;
}

export function uninstallExtension(id: string): boolean {
  const entry = extensionRegistry.get(id);
  if (!entry) return false;
  try {
    // Only delete directories we created under our own extensions root.
    // Installs are versioned (`<root>/<id>/<version>`), so remove the whole
    // per-extension directory; legacy flat installs (`<root>/<id>`) resolve
    // to the same top-level segment.
    const root = getExtensionsRoot();
    const resolved = path.resolve(entry.dir);
    if (resolved.startsWith(root + path.sep)) {
      const topLevel = path.relative(root, resolved).split(path.sep)[0];
      fs.rmSync(path.join(root, topLevel), { recursive: true, force: true });
    }
  } catch (err) {
    console.warn('[forge:ext] failed to remove extension dir:', (err as Error).message);
  }
  remotePermissions.forget(id);
  extensionRegistry.remove(id);
  return true;
}

// ── Extension host wiring ───────────────────────────────────────────────
//
// The host runs in a `utilityProcess` and never talks to the renderer
// directly (design §1.2): main owns the instance, and the workbench sees it
// through the `ext:host:*` channels.
// The trust and placement policies run before building each descriptor.
export const sshExecution = new SshExecution({
  permissions: remotePermissions, storageRoot: extensionStorageRoot, packageRoot: getExtensionsRoot,
  workspace: () => workspaceProvider(), safeMode: () => safeModeService.active,
  get: id => extensionRegistry.get(id), descriptor: toHostDescriptor, refresh: syncExtensionHost,
});

function placementFor(entry: InstalledExtensionRecord, trust: 'trusted' | 'restricted', safeMode = false) {
  return sshExecution.placement(entry, trust, safeMode);
}

function activatableExtensions(): InstalledExtensionRecord[] {
  // Safe Mode is checked first and at the source: nothing downstream should
  // have to remember it, and no descriptor may reach a generation while it
  // is on.
  if (safeModeService.active) return [];
  const trustState = getWorkspaceTrustStatus().state;
  return extensionRegistry
    .list()
    .filter((entry) => executable(placementFor(entry, trustState)));
}

/** Where per-extension storage lives. Under `userData`, never inside the
 *  install directory: an upgrade replaces the latter wholesale. */
function extensionStorageRoot(): string {
  return path.join(app.getPath('userData'), 'extension-storage');
}

/** Directory names are derived here, on the trusted side: the host writes
 *  only inside the path it is handed, and the id never becomes a path
 *  segment as the manifest spelled it (design §7). */
function storageKeyFor(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^\.+/, '') || 'extension';
}

/** Translates a registry record into what the loader needs, and nothing
 *  more: contributions stay on this side of the boundary. */
function toHostDescriptor(entry: InstalledExtensionRecord): ExtensionHostDescriptor {
  const storageRoot = extensionStorageRoot();
  const workspace = localWorkspaceDir();
  return {
    id: entry.id,
    version: entry.version,
    dir: entry.dir,
    main: entry.main,
    ...(entry.debuggers?.length && { debuggers: entry.debuggers }),
    globalStoragePath: path.join(storageRoot, 'global', storageKeyFor(entry.id)),
    // No workspace means no workspace-scoped storage: there is nothing to
    // scope it to, and inventing a path would leak state between projects.
    workspaceStoragePath: workspace
      ? path.join(storageRoot, 'workspace', storageKeyFor(workspace), storageKeyFor(entry.id))
      : null,
    extensionMode: app.isPackaged ? 'production' : 'development',
  };
}

const virtual = virtualDocuments(() => extensionHost,
  () => hostSession.current && getWorkspaceTrustStatus().state === 'trusted', () => editorRequests);

export const editorOverlays: EditorOverlays = new EditorOverlays(
  uri => documentMirror.get(uri)?.version,
  (owner, uri) => virtual.visible(uri) ? Promise.resolve(uri) : extensionFileSystem.authorise(owner, uri, 'read'),
);

const extensionSecrets = new ExtensionSecrets(
  new EncryptedSecretStore(() => path.join(app.getPath('userData'), 'extension-secrets'), safeStorage),
  () => getWorkspaceTrustStatus().state === 'trusted',
);

export const extensionUiBridge: WorkbenchUiBridge = new WorkbenchUiBridge(
  () => getWorkspaceTrustStatus().state === 'trusted',
  (owner, event) => extensionHost.request('window.uiEvent', event, { extensionId: owner }),
);

function runtimeSnapshot() {
  return {
    apiVersion: FORGE_VSCODE_API_VERSION,
    workspace: workspaceProvider(),
    colorTheme: selectedColorTheme(),
    trust: getWorkspaceTrustStatus().state === 'trusted',
    ...hostConfigurationSnapshot(),
    documents: openDocumentsSnapshot(),
    editors: editorLayout,
  };
}

const extensionHost: RoutedExtensionHost = new RoutedExtensionHost({
  snapshot: runtimeSnapshot,
  separate: descriptor => {
    if (descriptor.target === 'web') return webWorkerHost(descriptor);
    if (descriptor.target === 'ssh') return sshExecution.host(descriptor);
    throw new RpcError('HOST_UNAVAILABLE', 'No hay adaptador para ese entorno.');
  },
  launcher: createUtilityProcessLauncher({
    // Emitted by tsc next to this file's output, and copied by the packer.
    entryPoint: path.join(__dirname, 'extension-host', 'bootstrap.js'),
  }),
  // Rebuilt per generation, so a restart always reflects the current
  // workspace, trust decision and enabled set.
  initialize: () => {
    hostSession.initializing();
    const records = activatableExtensions();
    const trust = getWorkspaceTrustStatus().state;
    const extensions = records.map(entry => {
      const placement = placementFor(entry, trust);
      if (!executable(placement)) throw new RpcError('HOST_UNAVAILABLE', placement.reason);
      return { ...toHostDescriptor(entry), target: placement.target, main: placement.entry };
    });
    const renderers = safeModeService.active || !localWorkspaceDir() || getWorkspaceTrustStatus().state !== 'trusted'
      ? [] : extensionRegistry.list().filter(entry => entry.enabled && !!entry.notebookRenderer?.length);
    const targets = new Map(extensions.map(entry => [entry.id, entry.target]));
    const portable = records.filter(entry => targets.get(entry.id) !== 'ssh');
    const desktop = portable.filter(entry => targets.get(entry.id) === 'node');
    virtual.begin(portable.map(entry => entry.id));
    desktopFeatures.begin(portable, renderers, desktop);
    treeBridge.service.begin(records.map(entry => targets.get(entry.id) === 'node' ? entry : {
      ...entry, views: entry.views?.filter(view => view.type === 'tree'),
    }), trust === 'trusted' && !!localWorkspaceDir());
    const owners = extensions.map(d => d.id);
    extensionUiBridge.service.begin(owners);
    extensionSecrets.begin(owners);
    editorOverlays.begin(owners);
    languageBridge.service.begin(owners);
    return { ...runtimeSnapshot(), extensions };
  },
  onRequest: async (envelope) => {
    if (!hostSession.current) throw new RpcError('CANCELLED', 'La generación finalizó.');
    if (envelope.method === 'configuration.write') {
      const owner = envelope.extensionId ?? '';
      return writeHostSetting(configurationService, getWorkspaceTrustStatus().state === 'trusted', owner, envelope.payload);
    }
    if (envelope.method === 'languages.register') {
      return languageBridge.service.update(envelope.extensionId ?? '', envelope.payload as ProviderChange);
    }
    if (envelope.method === 'languages.ids') {
      const ids = extensionRegistry.list().filter(e => e.enabled).flatMap(e => e.languages.map(l => l.id));
      return languageBridge.languages([...ids, ...openDocumentsSnapshot().map(doc => doc.languageId)]);
    }
    if (envelope.method === 'languages.diagnostics' || envelope.method === 'editors.decorations') {
      return editorOverlays.handle(envelope.extensionId ?? '', envelope.method, envelope.payload);
    }
    if (envelope.method === 'storage.secrets') {
      return extensionSecrets.handle(envelope.extensionId ?? '', envelope.payload);
    }
    if (envelope.method === 'features.virtual') {
      return virtual.update(envelope.extensionId ?? '', envelope.payload as VirtualUpdate);
    }
    if (envelope.method.startsWith('features.')) {
      return desktopFeatures.handle(envelope.extensionId ?? '', envelope.method, envelope.payload);
    }
    if (envelope.method === 'window.revealTree') {
      const tree = treeBridge.service.reveal(envelope.extensionId ?? '', envelope.payload as HostTreeReveal);
      return tree && editorRequests ? editorRequests.revealTree(tree) : false;
    }
    if (envelope.method === 'window.tree') {
      return treeBridge.service.update(envelope.extensionId ?? '', envelope.payload as TreeChange);
    }
    if (envelope.method === 'window.ui') {
      return extensionUiBridge.service.handle(envelope.extensionId ?? '', envelope.payload);
    }
    if (envelope.method.startsWith('workspace.files.')) {
      try {
        return await workspaceFilesService.handle(envelope.extensionId ?? '',
          envelope.method.slice('workspace.files.'.length), envelope.payload);
      } catch (err) {
        if (err instanceof ExtensionFileSystemError) {
          throw new RpcError('INVALID_PAYLOAD', err.message, { code: err.code });
        }
        throw err;
      }
    }
    if (envelope.method === 'window.showMessage') {
      return showExtensionMessage(envelope.payload, envelope.extensionId ?? null);
    }
    if (envelope.method === 'workspace.applyEdit') {
      const owner = envelope.extensionId ?? '';
      const result = await workspaceEditService.apply(envelope.payload, owner);
      if ((envelope.payload as { rename?: unknown })?.rename && !result.applied &&
          result.reason !== 'Cambio de nombre cancelado.') {
        const extra = result.files.length ? '\nYa se modificaron ' + result.files.length + ' archivos.' : '';
        void showExtensionMessage({ severity: 'warn', message: (result.reason || 'Falló la edición.') + extra }, owner);
      }
      return result;
    }
    if (envelope.method === 'editors.show') {
      const body = envelope.payload as { uri?: unknown; preserveFocus?: unknown } | null;
      const uri = typeof body?.uri === 'string' ? body.uri : '';
      if (!uri) {
        throw new RpcError('INVALID_PAYLOAD', '"editors.show" requiere una uri.');
      }
      if (!editorRequests) {
        throw new RpcError('HOST_UNAVAILABLE', 'No hay ventana donde mostrar el documento.');
      }
      if (customResource(uri)) {
        return { shown: await virtual.show(envelope.extensionId ?? '', uri, body?.preserveFocus === true) };
      }
      // The path policy applies here too: revealing a file must not become
      // the way around what `workspace.fs` refuses.
      await extensionFileSystem.handle(envelope.extensionId ?? '', 'stat', { uri });
      const shown = await editorRequests.show(uri, {
        preserveFocus: body?.preserveFocus === true,
      });
      return { shown };
    }
    if (envelope.method === 'documents.open') {
      return openDocumentForExtension(envelope.payload, envelope.extensionId ?? '');
    }
    if (envelope.method === 'documents.save') {
      const owner = envelope.extensionId;
      const body = envelope.payload as { uri?: string; version?: number };
      if (!owner || typeof body?.uri !== 'string' || !Number.isSafeInteger(body.version)) {
        throw new RpcError('INVALID_PAYLOAD', 'Guardado sin documento, versión o extensión.');
      }
      if (getWorkspaceTrustStatus().state !== 'trusted') return { saved: false };
      const generation = extensionHost.state.generation;
      await extensionFileSystem.authorise(owner, body.uri, 'write');
      const document = documentMirror.get(body.uri);
      if (!hostSession.current || generation !== extensionHost.state.generation ||
        !document || document.version !== body.version || !editorRequests) return { saved: false };
      return { saved: await editorRequests.save(body.uri, document.content) };
    }
    if (ExtensionFileSystem.owns(envelope.method)) {
      if (!envelope.extensionId) {
        throw new RpcError('INVALID_PAYLOAD', 'La operación de archivo no declara su extensión.');
      }
      try {
        return await extensionFileSystem.handle(
          envelope.extensionId,
          ExtensionFileSystem.operationOf(envelope.method),
          envelope.payload,
        );
      } catch (err) {
        // The `FileSystemError` code travels as data so the host can rebuild
        // the class the extension catches on.
        if (err instanceof ExtensionFileSystemError) {
          throw new RpcError('INVALID_PAYLOAD', err.message, { code: err.code });
        }
        throw err;
      }
    }
    throw new RpcError(
      'UNSUPPORTED_API',
      `"${envelope.method}" no está soportado por Forge todavía.`,
    );
  },
});

function hostConfigurationSnapshot() {
  const state = getWorkspaceTrustStatus().state;
  const restricted = new Set(extensionRegistry.list().filter(record => record.enabled)
    .flatMap(record => resolveExtensionTrust(record, state).restrictedConfigurations));
  return hostSettings(configurationService.inspectAll(), restricted);
}

// ── Documentos ──────────────────────────────────────────────────────────
//
// Main no es dueño del texto —Monaco lo es— así que mantiene una réplica
// alimentada por el renderer, y la usa para responder lo único que importa:
// qué ve el usuario en ese archivo ahora mismo.

export const languageBridge: LanguageBridge = new LanguageBridge(
  extensionHost, uri => documentMirror.get(uri)?.version,
  (owner, uri) => extensionFileSystem.authorise(owner, uri, 'read'),
  async (owner, url) => (await showExtensionMessage({
    severity: 'info', message: '¿Abrir este enlace en el navegador?\n' + url,
    items: ['Cancelar', 'Abrir enlace'],
  }, owner)).selected === 'Abrir enlace',
);

const changedDuringStartup = new Set<string>();

const documentMirror = new DocumentMirror({
  notifyHost: (event, document) => {
    const uri = document?.uri ?? (event as { uri?: string }).uri;
    if (uri && (event.kind === 'change' || event.kind === 'close')) {
      editorOverlays.invalidate(uri, event.kind === 'close');
      languageBridge.service.invalidate(uri);
    }
    if (hostSession.current && extensionHost.state.status === 'starting' && uri) {
      changedDuringStartup.add(uri);
      return;
    }
    if (!hostSession.current || extensionHost.state.status !== 'running') return;
    void extensionHost
      .request('documents.sync', {
        kind: event.kind,
        uri,
        document,
      })
      .catch((err: Error) => {
        // The user typing must never fail because the host is busy.
        console.warn('[forge:ext-host] documento no sincronizado:', err.message);
      });
  },
  log: (message) => console.warn('[forge:ext-host]', message),
});

// Editor layout, mirrored the same way as the documents: the renderer owns
// it, main relays it, the host reads it. The whole picture travels on each
// change because there is a handful of editors, not a stream of them.
let editorLayout: { editors: unknown[]; activeUri: string | null } = {
  editors: [],
  activeUri: null,
};

/** Applies the editor layout published by the renderer. */
export function syncExtensionEditors(raw: unknown): void {
  const payload = raw as { editors?: unknown; activeUri?: unknown } | null;
  editorLayout = {
    editors: Array.isArray(payload?.editors) ? payload.editors : [],
    activeUri: typeof payload?.activeUri === 'string' ? payload.activeUri : null,
  };
  if (!hostSession.current || extensionHost.state.status !== 'running') return;
  void extensionHost.request('editors.sync', editorLayout).catch((err: Error) => {
    console.warn('[forge:ext-host] editores no sincronizados:', err.message);
  });
}

let editorRequests: Pick<EditorRequests, 'revealTree' | 'show' | 'prepare' | 'save' | 'apply' | 'cancel'> | undefined;
type SaveWorkspaceFile = (file: string, text: string, expected: string) => Promise<{ saved: boolean }>;
let saveWorkspaceFile: SaveWorkspaceFile | undefined;

export function configureExtensionEditors(requests: typeof editorRequests, saveFile: SaveWorkspaceFile) {
  editorRequests = requests;
  saveWorkspaceFile = saveFile;
}

/** Applies one document event from the renderer. Invalid payloads are
 *  dropped at the boundary instead of half-applied. */
export function syncExtensionDocument(raw: unknown): void {
  const event = parseDocumentSyncEvent(raw);
  if (!event) return;
  if (event.kind === 'close') virtual.closed(event.uri);
  else {
    const uri = event.kind === 'open' ? event.document.uri : event.uri;
    if (customResource(uri) && !virtual.visible(uri)) return;
  }
  documentMirror.apply(event);
}

/** Open buffers, for the handshake. */
function openDocumentsSnapshot(): ReturnType<DocumentMirror['snapshot']> {
  return documentMirror.snapshot().filter(doc => !customResource(doc.uri) || virtual.visible(doc.uri));
}

// ── workspace.fs ────────────────────────────────────────────────────────
//
// The policy (what an extension may touch) is main's, and it is applied on
// the real path. The filesystem itself is a port, so a remote workspace
// goes through the same abstraction as the workbench: main injects the SSH
// bridge, and without one a remote URI fails typed instead of silently
// resolving against the local disk.

let remoteFileSystemBridge: RemoteFileSystemBridge | null = null;

/** Wires SSH support for `workspace.fs`; called once from main. */
export function configureExtensionRemoteFileSystem(bridge: RemoteFileSystemBridge | null): void {
  remoteFileSystemBridge = bridge;
}

const extensionFileSystemPort = new NodeExtensionFileSystem({
    get remote() {
      return remoteFileSystemBridge;
    },
});
const extensionFileSystem = new ExtensionFileSystem({
  fs: extensionFileSystemPort,
  scopesFor: (extensionId) => {
    const entry = extensionRegistry.get(extensionId);
    const descriptor = entry ? toHostDescriptor(entry) : null;
    return {
      workspace: workspaceProvider(),
      extensionDir: entry?.dir ?? '',
      storagePaths: descriptor
        ? [descriptor.globalStoragePath, descriptor.workspaceStoragePath]
        : [],
    };
  },
  onRefused: (extensionId, target, message) => {
    // A refusal is data for the compatibility report, not just a log line:
    // it is how we learn whether the policy is too strict for real
    // extensions instead of guessing.
    console.warn(`[forge:ext-host] "${extensionId}" rechazada sobre "${target}": ${message}`);
  },
});

const workspaceFilesService = new WorkspaceFilesService({
  fs: extensionFileSystemPort,
  access: extensionFileSystem,
  workspace: () => workspaceProvider(),
  configuration: () => hostConfigurationSnapshot().configuration,
  emit: (owner, event) => {
    if (!hostSession.current || extensionHost.state.status !== 'running') return;
    void extensionHost.request('workspace.files.changed', event, { extensionId: owner })
      .catch((err) => console.warn('[forge:ext-host] watcher no propagado:', err.message));
  },
  warn: (message) => console.warn('[forge:ext-host]', message),
});

/**
 * `workspace.openTextDocument` for a file with no editor open. The mirror
 * answers first: a file the user has open with unsaved changes must read as
 * the buffer, never as what is on disk.
 */
async function openDocumentForExtension(
  payload: unknown,
  extensionId: string,
): Promise<unknown> {
  const uri = (payload as { uri?: unknown } | null)?.uri;
  if (typeof uri !== 'string' || !uri) {
    throw new RpcError('INVALID_PAYLOAD', '"documents.open" requiere una uri.');
  }

  if (customResource(uri)) return virtual.read(extensionId, uri);
  const mirrored = documentMirror.get(uri);
  if (mirrored) return mirrored;

  const content = await readFileForExtension(uri, extensionId);
  return {
    uri,
    languageId: 'plaintext',
    version: 1,
    content,
    isDirty: false,
  };
}

/** Reads a file for `openTextDocument`, under the same path policy as
 *  `workspace.fs`: opening a document must not be a way around it. */
async function readFileForExtension(uri: string, extensionId: string): Promise<string> {
  const bytes = await extensionFileSystem.handle(
    extensionId,
    'readFile',
    { uri },
  ) as { data: Uint8Array };
  return Buffer.from(bytes.data).toString('utf8');
}

// `workspace.applyEdit`. All or nothing: everything is validated —policy,
// versions, overlaps— before a single character is written.
const workspaceEditService = new WorkspaceEditService({
  mirror: documentMirror,
  registeredRename: (owner, id) => languageBridge.service.registered(owner, id, 'rename'),
  reviewRename: async (owner, files) => {
    const count = files.reduce((sum, file) => sum + file.edits.length, 0);
    const list = files.map(file => file.uri + ' (' + file.edits.length + ')').join('\n');
    const result = await showExtensionMessage({
      severity: 'warn', items: ['Cancelar', 'Aplicar cambios'],
      message: 'Renombrar símbolo · ' + count + ' cambios\n' + list +
        '\nLos archivos cerrados se escribirán en disco.',
    }, owner);
    return result.selected === 'Aplicar cambios';
  },
  generation: () => hostSession.current ? extensionHost.state.generation : null,
  authorise: async (uri, extensionId) => {
    // The same policy as `workspace.fs`, and for the same reason: editing
    // must not be the way around what the filesystem refuses.
    if (!extensionId || !hostSession.current) throw new RpcError('CANCELLED', 'Generación inactiva.');
    await extensionFileSystem.authorise(extensionId, uri, 'write');
  },
  readFile: (uri, extensionId) => readFileForExtension(uri, extensionId),
  writeFile: async (uri, content, extensionId, expected) => {
    const generation = extensionHost.state.generation;
    const real = await extensionFileSystem.authorise(extensionId, uri, 'write');
    if (!hostSession.current || generation !== extensionHost.state.generation || !saveWorkspaceFile || documentMirror.get(uri) ||
        !(await saveWorkspaceFile(real, content, expected)).saved) {
      throw new Error('El archivo cambió antes de guardar.');
    }
  },
  applyInRenderer: async (uri, edits, expected) => (
    hostSession.current && editorRequests ? editorRequests.apply(uri, edits, expected) : false
  ),
  log: (message) => console.warn('[forge:ext-host]', message),
});

// ── window.showMessage ──────────────────────────────────────────────────
// The host asks, the renderer shows, the user (maybe) picks. Main holds the
// promise in between: the notification is not modal, so the answer can take
// as long as the user takes — or never come, if they dismiss it.

interface PendingMessage {
  extensionId: string | null;
  resolve: (selected: string | undefined) => void;
  timer: ReturnType<typeof setTimeout>;
  items: string[];
}

const pendingMessages = new Map<number, PendingMessage>();
let nextMessageId = 1;

async function showExtensionMessage(
  payload: unknown,
  extensionId: string | null,
): Promise<{ selected: string | undefined }> {
  const body = payload as
    | { severity?: unknown; message?: unknown; items?: unknown; modal?: unknown }
    | null;
  const message = body && typeof body.message === 'string' ? body.message : '';
  if (!message) {
    throw new RpcError('INVALID_PAYLOAD', '"window.showMessage" requiere un mensaje.');
  }
  const severity = body?.severity === 'warn' || body?.severity === 'error'
    ? body.severity
    : 'info';
  const items = Array.isArray(body?.items)
    ? body.items.filter((item): item is string => typeof item === 'string')
    : [];

  const windows = BrowserWindow.getAllWindows();
  if (windows.length === 0) {
    // Nowhere to show it. Resolving as "dismissed" keeps the extension
    // moving; hanging would be worse than not being seen.
    return { selected: undefined };
  }

  const id = nextMessageId++;
  const selected = await new Promise<string | undefined>((resolve) => {
    const timer = setTimeout(() => resolveExtensionMessage(id, null), UI_TIMEOUT);
    pendingMessages.set(id, { resolve, timer, items, extensionId });
    for (const win of windows) {
      win.webContents.send('ext:host:message', { id, severity, message, items, extensionId });
    }
  });
  return { selected };
}

/** Called from the renderer when the user picks an item or dismisses. */
export function resolveExtensionMessage(id: number, selection: string | null): void {
  const pending = pendingMessages.get(id);
  if (!pending) return;
  pendingMessages.delete(id);
  clearTimeout(pending.timer);
  pending.resolve(typeof selection === 'string' && pending.items.includes(selection) ? selection : undefined);
  broadcast('ext:host:message:closed', id);
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload);
  }
}

// Who activates and when. It owns the event index and the per-extension
// activation state, so every trigger — command, language, startup,
// workspaceContains — agrees on what is already running.
const activationService = new ExtensionActivationService({
  host: extensionHost,
  activatable: () => activatableExtensions().map((entry) => ({
    id: entry.id,
    activationEvents: effectiveActivationEvents(entry),
  })),
  ensureRunning: () => startExtensionHost(),
  workspaceContains: (patterns) => scanWorkspaceForPatterns(localWorkspaceDir(), patterns),
  log: (message) => console.warn('[forge:ext-host]', message),
  onDidChange: () => broadcast('ext:host:activation', getExtensionActivationReport()),
});

export const desktopFeatures = new DesktopFeatures({
  showEditor: (client, file) => editorRequests?.prepare(client, file) ?? Promise.resolve(false),
  webviewStorage: new EncryptedSecretStore(() => path.join(app.getPath('userData'), 'extension-webviews'), safeStorage),
  taskDiagnostics: groups => editorOverlays.taskDiagnostics(groups),
  workspace: localWorkspaceDir,
  host: extensionHost, trusted: () => !!localWorkspaceDir() && getWorkspaceTrustStatus().state === 'trusted',
  access: extensionFileSystem, fs: extensionFileSystemPort,
  activate: (owner, reason) => activationService.activate(owner, reason),
});
export const treeBridge: TreeBridge = new TreeBridge(extensionHost, view => activationService.fire({ kind: 'view', view }));

// The command registry the host publishes. It listens to the host's own
// event stream rather than being pushed to, so a restart clears it without
// anyone having to remember to.
const commandDispatcher = new ExtensionCommandDispatcher({
  host: extensionHost,
  activation: activationService,
  onRegistryChanged: (commands) => broadcast('ext:host:commands', commands),
  log: (message) => console.warn('[forge:ext-host]', message),
});
function reconcileStartupBuffers() {
  // Events may arrive between building the snapshot and the handshake reply.
  // Publish only the last state of each affected URI, then the layout, before
  // dispatching any startup activations on this ordered channel.
  for (const uri of changedDuringStartup) {
    const document = documentMirror.get(uri);
    void extensionHost.request('documents.sync', {
      kind: document ? 'open' : 'close', uri, document,
    }).catch(() => undefined);
  }
  changedDuringStartup.clear();
  syncExtensionEditors(editorLayout);
}

function releaseHostResources() {
  editorRequests?.cancel();
  virtual.begin([]);
  changedDuringStartup.clear();
  workspaceFilesService.dispose();
  extensionUiBridge.service.reset();
  extensionSecrets.begin([]);
  editorOverlays.begin([]);
  languageBridge.service.begin([]);
  desktopFeatures.begin([]);
  treeBridge.service.begin([]);
  for (const id of pendingMessages.keys()) resolveExtensionMessage(id, null);
}

const hostSession: HostSession = new HostSession(extensionHost, () => activatableExtensions().length > 0, () => {
  activationService.invalidate();
  releaseHostResources();
});

extensionHost.onEvent((event) => {
  if (event.type === 'state' && event.state.status !== 'running') {
    releaseHostResources();
  }
  if (event.type === 'separate-error' && event.generation === extensionHost.state.generation && hostSession.current) {
    const owner = event.extensionId;
    virtual.release(owner);
    workspaceFilesService.disposeOwner(owner);
    extensionUiBridge.service.releaseOwner(owner);
    extensionSecrets.release(owner);
    editorOverlays.release(owner);
    languageBridge.service.release(owner);
    treeBridge.service.release(owner);
    desktopFeatures.releaseIsolated(owner);
    for (const [id, pending] of pendingMessages) if (pending.extensionId === owner) resolveExtensionMessage(id, null);
  }
  commandDispatcher.handleHostEvent(event);
  activationService.handleHostEvent(event);
  if (event.type === 'state' && event.state.status === 'running' && hostSession.current) {
    reconcileStartupBuffers();
    if (!event.state.restartsInWindow) void desktopFeatures.restorePanels();
    updateHostTheme();
    // Also applies to manual restarts and recovery from process death.
    void activationService.fire({ kind: 'startupFinished' });
    void fireWorkspaceContainsActivation();
    for (const language of new Set(openDocumentsSnapshot().map(document => document.languageId))) {
      void activationService.fire({ kind: 'language', language });
    }
  }
});

// Settings changed under the host's feet: push the new snapshot instead of
// restarting. A restart would deactivate every extension over a value they
// may not even read.
configurationService.onDidChange(() => {
  if (!hostSession.current || extensionHost.state.status !== 'running') return;
  const { configuration: values, scopes } = hostConfigurationSnapshot();
  void extensionHost
    .request('configuration.update', { values, scopes })
    .catch((err) => console.warn('[forge:ext-host] configuración no propagada:', err.message));
});

/** Activation metrics and failures of the live generation, for the UI. */
export function getExtensionActivationReport(): {
  metrics: ActivationMetric[];
  failures: ActivationFailure[];
} {
  return { metrics: activationService.metrics(), failures: activationService.failures() };
}

/** Fires a workbench trigger (`onLanguage`, `onStartupFinished`). Never
 *  rejects: the user opening a file is not asking for an activation, and a
 *  broken extension must not surface as a failed file open. */
export async function fireExtensionActivation(
  trigger: { kind: 'startupFinished' } | { kind: 'language'; language: string },
): Promise<void> {
  try {
    if (activationService.candidatesFor(trigger).length === 0) return;
    await startExtensionHost();
    await activationService.fire(trigger);
  } catch (err) {
    console.warn('[forge:ext-host] trigger falló:', (err as Error).message);
  }
}

/** Resolves `workspaceContains:` for the open workspace. Called on startup
 *  and on every workspace switch. */
export async function fireWorkspaceContainsActivation(): Promise<void> {
  try {
    await activationService.fireWorkspaceContains();
  } catch (err) {
    console.warn('[forge:ext-host] workspaceContains falló:', (err as Error).message);
  }
}

/** Command ids the running generation can actually execute. The renderer
 *  needs this synchronously to decide whether a keystroke is consumed. */
export function getExtensionCommandRegistry(): CommandRegistration[] {
  return commandDispatcher.registered();
}

/** Runs an extension command, activating its owner on demand. */
export async function executeExtensionCommand(command: string, args: unknown[] = []): Promise<unknown> {
  await hostSession.settled();
  return commandDispatcher.execute(command, args);
}

export function getExtensionHostState(): ExtensionHostState {
  return extensionHost.state;
}

export function onExtensionHostEvent(
  listener: (event: ExtensionHostEvent) => void,
): () => void {
  return extensionHost.onEvent(listener);
}

/** Starts the host unless there is nothing it could ever run. Failure is
 *  reported, never thrown: a host that will not come up must not stop Forge
 *  from opening. */
export async function startExtensionHost(): Promise<ExtensionHostState> {
  try {
    return await hostSession.start();
  } catch (err) {
    console.warn('[forge:ext-host] no arrancó:', (err as Error).message);
    return extensionHost.state;
  }
}

export function restartExtensionHost(reason = 'petición del usuario'): Promise<ExtensionHostState> {
  return hostSession.refresh(reason, true);
}

export function stopExtensionHost(reason = 'cierre de Forge'): Promise<void> {
  return hostSession.stop(reason);
}

/**
 * Reacts to a change in what the host is allowed to run (trust decision,
 * workspace switch, enable/disable). Revoking trust must not leave a
 * generation alive with code already loaded, so the host stops outright
 * when nothing is activatable any more; otherwise it restarts, because the
 * handshake payload is what carries the new set and it is only sent once
 * per generation.
 */
export async function syncExtensionHost(reason: string): Promise<void> {
  try {
    await hostSession.refresh(reason);
    await hostSession.settled();
  } catch (err) {
    // The install/trust decision was already persisted. Do not report a
    // failed installation simply because the separate host could not start.
    console.warn('[forge:ext-host] no se pudo actualizar:', (err as Error).message);
  }
}

export function changeExtensionWorkspace(): Promise<void> {
  remotePermissions.clear();
  documentMirror.clear();
  editorLayout = { editors: [], activeUri: null };
  return syncExtensionHost('cambio de carpeta');
}
