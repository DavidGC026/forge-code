import { loadConfig, saveConfig } from '../../config';
import { RemotePermissions } from '../application/remote-permissions';
import { type WorkspaceTrustStatusPayload } from '../domain/extension-dto';
import { isRemoteWorkspaceUri } from '../domain/workspace-trust';
import { WorkspaceTrustService } from '../application/workspace-trust-service';
import { ForgeWorkspaceTrustStore } from '../infrastructure/forge-workspace-trust-store';
import {
  ConfigurationService,
  type ConfigurationInspection,
  type WritableConfigurationScope,
} from '../application/configuration-service';
import { claudeDefaults } from '../infrastructure/claude-defaults';
import { javaDefaults } from '../infrastructure/java-defaults';
import { ForgeWorkspaceSettingsStore } from '../infrastructure/forge-workspace-settings-store';
import { extensionRegistry } from '../composition/profile';

export function createWindowSettings() {
  // Main owns which workspace is open; the facade only needs a provider that
  // yields it verbatim — a local path, a remote URI, or null. Trust cares
  // about remote workspaces (session-specific decisions), so the raw value is
  // what crosses the boundary and the local-only view is derived here.
  let workspaceProvider: () => string | null = () => null;

  /** Wires the active-workspace provider; called once from main. */
  function configureExtensionWorkspace(provider: () => string | null): void {
    workspaceProvider = provider;
  }

  function localWorkspaceDir(): string | null {
    const workspace = workspaceProvider();
    return workspace && !isRemoteWorkspaceUri(workspace) ? workspace : null;
  }

  // User-scope setting values live under their own forge-config.json key so
  // they survive uninstall/reinstall of the extension that declares them.
  const trustedLocal = () => !!localWorkspaceDir() && getWorkspaceTrustStatus().state === 'trusted';
  const adjustJava = javaDefaults(trustedLocal);
  const adjustClaude = claudeDefaults({
    trustedLocal, directory: () => extensionRegistry.get('anthropic.claude-code')?.dir,
  });
  const configurationService = new ConfigurationService({
    records: () => extensionRegistry.list(),
    runtimeDefaults: entries => adjustClaude(adjustJava(entries)),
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
  /** Trust of the open workspace, for IPC and the extension payloads. */
  function getWorkspaceTrustStatus(): WorkspaceTrustStatusPayload {
    return workspaceTrustService.status();
  }

  /** Records the user's decision for the open workspace. Throws
   *  `WorkspaceTrustError` when the workspace cannot hold one (none open, or
   *  a malformed remote URI). */
  function setWorkspaceTrusted(trusted: boolean): WorkspaceTrustStatusPayload {
    return trusted ? workspaceTrustService.grant() : workspaceTrustService.revoke();
  }

  /** Notifies after every trust decision. Returns the unsubscribe. */
  function onWorkspaceTrustChanged(
    listener: (status: WorkspaceTrustStatusPayload) => void,
  ): () => void {
    return workspaceTrustService.onDidChange(listener);
  }

  /** Every setting contributed by installed extensions, fully resolved. */
  function listConfiguration(): ConfigurationInspection[] {
    return configurationService.inspectAll();
  }

  /** Writes (`undefined` clears) a setting value in the given scope. */
  function setConfigurationValue(
    key: string,
    value: unknown,
    scope: WritableConfigurationScope = 'user', language?: string,
  ): void {
    configurationService.setValue(key, value, scope, language);
  }

  /** Notifies after every configuration write. Returns the unsubscribe. */
  function onExtensionConfigurationChanged(
    listener: (key: string, scope: WritableConfigurationScope) => void,
  ): () => void {
    return configurationService.onDidChange(listener);
  }


  return {
    configurationService,
    workspaceProvider: () => workspaceProvider(),
    localWorkspaceDir,
    remotePermissions,
    configureExtensionWorkspace,
    getWorkspaceTrustStatus,
    setWorkspaceTrusted,
    onWorkspaceTrustChanged,
    listConfiguration,
    setConfigurationValue,
    onExtensionConfigurationChanged,
  };
}
