import { isEditorCommand } from './extensions/domain/editor-commands';
import { viewColumn } from './extensions/domain/editor-tabs';
import { bindMounts } from './extensions/ipc/virtual-files';
import { inMount, type VirtualFileUpdate } from './extensions/domain/virtual-files';
import { virtualDocuments } from './extensions/ipc/virtual-documents';
import { customResource, type VirtualUpdate } from './extensions/domain/virtual-documents';
import { SshExecution } from './extensions/infrastructure/hosts/ssh/execution';
import { webWorkerHost } from './extensions/infrastructure/hosts/web-worker';
import { HostSession } from './extensions/application/host-session';
import { bindExtensionHealth } from './extensions/ipc/extension-health';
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
import { app, BrowserWindow, safeStorage } from 'electron';
import { ExtensionSecrets } from './extensions/application/extension-secrets';
import { EncryptedSecretStore } from './extensions/infrastructure/encrypted-secret-store';
import * as path from 'path';
import { saveParticipants } from './extensions/application/save-participants';
import { RoutedExtensionHost } from './extensions/infrastructure/hosts/routed-host';
import { executable } from './extensions/domain/host-placement';
import type { InstalledExtensionRecord } from './extensions/domain/extension-manifest';
import { FORGE_VSCODE_API_VERSION } from './extensions/domain/vscode-engine';
import { resolveExtensionTrust } from './extensions/domain/workspace-trust';
import { createUtilityProcessLauncher } from './extensions/infrastructure/hosts/utility-process-host';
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
import { RpcError } from './extensions/domain/rpc-protocol';
import {
  ExtensionFileSystem,
  ExtensionFileSystemError,
} from './extensions/application/extension-file-system';
import {
  NodeExtensionFileSystem,
  type RemoteFileSystemBridge,
} from './extensions/infrastructure/node-extension-file-system';
import { DocumentMirror, parseDocumentSyncEvent } from './extensions/application/document-mirror';
import { WorkspaceEditService } from './extensions/application/workspace-edit-service';
import { WorkspaceFilesService } from './extensions/application/workspace-files-service';
import { hostSettings, writeHostSetting } from './extensions/application/host-configuration';
import {
  extensionRegistry,
  getExtensionsRoot,
  selectedColorTheme,
  safeModeService,
} from './extensions/composition/profile';
import { createWindowSettings } from './extensions/composition/settings';
import { createPackageView } from './extensions/composition/packages';

export function createExtensionRuntime(
  editorWindow?: BrowserWindow,
  forgetInOtherWindows?: (id: string) => void,
) {
  const settings = createWindowSettings();
  const { getWorkspaceTrustStatus, configurationService, localWorkspaceDir, workspaceProvider, remotePermissions } = settings;
  const packages = createPackageView(getWorkspaceTrustStatus, placementFor, id => {
    remotePermissions.forget(id);
    forgetInOtherWindows?.(id);
  });

  function updateHostTheme() {
    if (!hostSession.current || extensionHost.state.status !== 'running') return;
    void extensionHost.request('window.theme', selectedColorTheme()).catch(() => undefined);
  }

  // ── Extension host wiring ───────────────────────────────────────────────
  //
  // The host runs in a `utilityProcess` and never talks to the renderer
  // directly (design §1.2): main owns the instance, and the workbench sees it
  // through the `ext:host:*` channels.
  // The trust and placement policies run before building each descriptor.
  const sshExecution = new SshExecution({
    permissions: remotePermissions, storageRoot: extensionStorageRoot, packageRoot: getExtensionsRoot,
    workspace: () => workspaceProvider(), safeMode: () => safeModeService.active,
    get: id => extensionRegistry.get(id), descriptor: toHostDescriptor, refresh: syncExtensionHost,
    list: () => extensionRegistry.list(), settings: () => hostConfigurationSnapshot().configuration,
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

  const mountBridge: ReturnType<typeof bindMounts> = bindMounts(() => extensionHost, {
    trusted: () => hostSession.current && !!localWorkspaceDir() && !safeModeService.active &&
      getWorkspaceTrustStatus().state === 'trusted',
    occupied: scheme => virtual.has(scheme),
    activate: (owner, reason) => activationService.activate(owner, reason),
  }, (uri, dirty) => documentMirror.snapshot().some(doc => inMount(uri, doc.uri) && (!dirty || doc.isDirty)));
  const mounts = mountBridge.service;

  const editorOverlays: EditorOverlays = new EditorOverlays(
    uri => documentMirror.get(uri)?.version,
    (owner, uri) => virtual.visible(uri) ? Promise.resolve(uri) :
      customResource(uri) ? mounts.authorise(owner, uri) : extensionFileSystem.authorise(owner, uri, 'read'),
  );

  const extensionSecrets = new ExtensionSecrets(
    new EncryptedSecretStore(() => path.join(app.getPath('userData'), 'extension-secrets'), safeStorage),
    () => getWorkspaceTrustStatus().state === 'trusted',
  );

  const extensionUiBridge: WorkbenchUiBridge = new WorkbenchUiBridge(
    () => getWorkspaceTrustStatus().state === 'trusted',
    (owner, event) => extensionHost.request('window.uiEvent', event, { extensionId: owner }),
  );

  const extensionHealth = bindExtensionHealth(() => extensionHost.processId);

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
    observeRequest: result => extensionHealth.health.record(result),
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
        return { ...toHostDescriptor(entry), target: placement.target, main: placement.entry,
          virtualFiles: placement.target !== 'ssh' && entry.capabilities.virtualWorkspaces.supported !== 'unsupported' };
      });
      const renderers = safeModeService.active || !localWorkspaceDir() || getWorkspaceTrustStatus().state !== 'trusted'
        ? [] : extensionRegistry.list().filter(entry => entry.enabled && !!entry.notebookRenderer?.length);
      extensionHealth.health.begin(extensions);
      const targets = new Map(extensions.map(entry => [entry.id, entry.target]));
      const portable = records.filter(entry => targets.get(entry.id) !== 'ssh');
      const desktop = portable.filter(entry => targets.get(entry.id) === 'node');
      virtual.begin(portable.map(entry => entry.id));
      mounts.begin(portable);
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
      if (envelope.method === 'features.mounts') {
        return mounts.update(envelope.extensionId ?? '', envelope.payload as VirtualFileUpdate);
      }
      if (envelope.method === 'features.virtual') {
        const data = envelope.payload as VirtualUpdate;
        if (data?.action === 'register' && mounts.has(data.scheme)) return false;
        const result = virtual.update(envelope.extensionId ?? '', data);
        if (result && data.action !== 'change') mounts.changed(false);
        return result;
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
      if (envelope.method === 'editors.command') {
        const command = (envelope.payload as { command?: unknown })?.command;
        if (!editorRequests || !envelope.extensionId || !hostSession.current || !isEditorCommand(command) ||
            getWorkspaceTrustStatus().state !== 'trusted' || safeModeService.active) return false;
        return editorRequests.command(command, envelope.extensionId);
      }
      if (envelope.method === 'editors.close') {
        const { uri, version, viewColumn: column } = (envelope.payload ?? {}) as
          { uri?: unknown; version?: unknown; viewColumn?: unknown };
        if (!editorRequests || !envelope.extensionId || getWorkspaceTrustStatus().state !== 'trusted' ||
            typeof uri !== 'string' || customResource(uri) || !Number.isSafeInteger(version)) return false;
        await extensionFileSystem.authorise(envelope.extensionId, uri, 'read');
        const document = documentMirror.get(uri);
        if (!hostSession.current || !document || document.version !== version || document.isDirty) return false;
        return editorRequests.close(uri, document.content, viewColumn(column));
      }
      if (envelope.method === 'editors.show') {
        const body = envelope.payload as { uri?: unknown; preserveFocus?: unknown; viewColumn?: unknown } | null;
        const uri = typeof body?.uri === 'string' ? body.uri : '';
        const placement = { preserveFocus: body?.preserveFocus === true, viewColumn: viewColumn(body?.viewColumn) };
        if (!uri) {
          throw new RpcError('INVALID_PAYLOAD', '"editors.show" requiere una uri.');
        }
        if (!editorRequests) {
          throw new RpcError('HOST_UNAVAILABLE', 'No hay ventana donde mostrar el documento.');
        }
        if (customResource(uri) && mounts.root(uri)) {
          await mounts.authorise(envelope.extensionId ?? '', uri);
          return { shown: await editorRequests.show(uri, placement) };
        }
        if (customResource(uri)) {
          return { shown: await virtual.show(envelope.extensionId ?? '', uri, placement) };
        }
        // The path policy applies here too: revealing a file must not become
        // the way around what `workspace.fs` refuses.
        await extensionFileSystem.handle(envelope.extensionId ?? '', 'stat', { uri });
        return { shown: await editorRequests.show(uri, placement) };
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
        if (customResource(body.uri)) await mounts.authorise(owner, body.uri, true);
        else await extensionFileSystem.authorise(owner, body.uri, 'write');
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
          const service = mounts.handles(envelope.payload) ? mounts : extensionFileSystem;
          return await service.handle(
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

  const languageBridge: LanguageBridge = new LanguageBridge(
    extensionHost, uri => documentMirror.get(uri)?.version,
    (owner, uri) => extensionFileSystem.authorise(owner, uri, 'read'),
    async (owner, url) => (await showExtensionMessage({
      severity: 'info', message: '¿Abrir este enlace en el navegador?\n' + url,
      items: ['Cancelar', 'Abrir enlace'],
    }, owner)).selected === 'Abrir enlace',
    () => fireExtensionActivation({ kind: 'workspaceSymbol' }),
    owner => {
      if (!hostSession.current || safeModeService.active || !localWorkspaceDir() ||
          getWorkspaceTrustStatus().state !== 'trusted') return false;
      const entry = extensionRegistry.get(owner);
      return !!entry?.enabled && placementFor(entry, 'trusted').target === 'node';
    },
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

  async function fileOperation(event: import('./extensions/domain/workspace-glob').FileOperation, before = false) {
    const root = localWorkspaceDir();
    if (!root || !hostSession.current || extensionHost.state.status !== 'running' ||
        getWorkspaceTrustStatus().state !== 'trusted') return;
    const inside = (file: string) => {
      const relative = path.relative(root, file);
      return path.isAbsolute(file) && relative && relative !== '..' &&
        !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
    };
    if (!inside(event.path) || (event.kind === 'rename' && !inside(event.target))) return;
    const method = before ? 'workspace.beforeOperation' : 'workspace.operation';
    await extensionHost.request(method, event, { timeoutMs: before ? 3500 : 2000 }).catch(() => undefined);
  }

  function syncExtensionEditors(raw: unknown): void {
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

  let editorRequests: Pick<EditorRequests, 'command' | 'revealTree' | 'show' | 'prepare' | 'save' | 'close' | 'apply' | 'cancel'> | undefined;
  type SaveWorkspaceFile = (file: string, text: string, expected: string) => Promise<{ saved: boolean }>;
  let saveWorkspaceFile: SaveWorkspaceFile | undefined;

  function configureExtensionEditors(requests: typeof editorRequests, saveFile: SaveWorkspaceFile) {
    editorRequests = requests;
    saveWorkspaceFile = saveFile;
  }

  /** Applies one document event from the renderer. Invalid payloads are
   *  dropped at the boundary instead of half-applied. */
  function syncExtensionDocument(raw: unknown): void {
    const event = parseDocumentSyncEvent(raw);
    if (!event) return;
    if (event.kind === 'close') virtual.closed(event.uri);
    else {
      const uri = event.kind === 'open' ? event.document.uri : event.uri;
      if (customResource(uri) && !virtual.visible(uri) && !mounts.root(uri)) return;
    }
    documentMirror.apply(event);
  }

  /** Open buffers, for the handshake. */
  function openDocumentsSnapshot(): ReturnType<DocumentMirror['snapshot']> {
    return documentMirror.snapshot().filter(doc => !customResource(doc.uri) || virtual.visible(doc.uri) || mounts.root(doc.uri));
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
  function configureExtensionRemoteFileSystem(bridge: RemoteFileSystemBridge | null): void {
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

    if (customResource(uri)) {
      if (!mounts.root(uri)) return virtual.read(extensionId, uri);
      await mounts.authorise(extensionId, uri);
      return documentMirror.get(uri) ?? mounts.document(extensionId, uri);
    }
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
  const prepareSave = saveParticipants({
    generation: () => hostSession.current && extensionHost.state.status === 'running' &&
      getWorkspaceTrustStatus().state === 'trusted' ? extensionHost.state.generation : null,
    read: uri => documentMirror.get(uri),
    request: (uri, version, reason) => extensionHost.request('documents.willSave', { uri, version, reason }, { timeoutMs: 1600 }),
    authorize: async (owner, uri) => {
      const entry = extensionRegistry.get(owner);
      if (!entry || !entry.enabled || !executable(placementFor(entry, 'trusted')))
        throw new RpcError('CANCELLED', 'La extensión ya no está disponible.');
      if (customResource(uri)) await mounts.authorise(owner, uri, true);
      else await extensionFileSystem.authorise(owner, uri, 'write');
    },
    apply: async (uri, edits, expected) => !!editorRequests && editorRequests.apply(uri, edits, expected),
  });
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
      if (customResource(uri) && documentMirror.get(uri)) await mounts.authorise(extensionId, uri, true);
      else await extensionFileSystem.authorise(extensionId, uri, 'write');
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

    if (!editorWindow || editorWindow.isDestroyed() || editorWindow.webContents.isDestroyed()) {
      // Nowhere to show it. Resolving as "dismissed" keeps the extension
      // moving; hanging would be worse than not being seen.
      return { selected: undefined };
    }

    const id = nextMessageId++;
    const selected = await new Promise<string | undefined>((resolve) => {
      const timer = setTimeout(() => resolveExtensionMessage(id, null), UI_TIMEOUT);
      pendingMessages.set(id, { resolve, timer, items, extensionId });
      send('ext:host:message', { id, severity, message, items, extensionId });
    });
    return { selected };
  }

  /** Called from the renderer when the user picks an item or dismisses. */
  function resolveExtensionMessage(id: number, selection: string | null): void {
    const pending = pendingMessages.get(id);
    if (!pending) return;
    pendingMessages.delete(id);
    clearTimeout(pending.timer);
    pending.resolve(typeof selection === 'string' && pending.items.includes(selection) ? selection : undefined);
    send('ext:host:message:closed', id);
  }

  function send(channel: string, payload: unknown) {
    if (editorWindow && !editorWindow.isDestroyed() && !editorWindow.webContents.isDestroyed()) {
      editorWindow.webContents.send(channel, payload);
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
    onDidChange: () => send('ext:host:activation', getExtensionActivationReport()),
  });

  const desktopFeatures = new DesktopFeatures({
    showEditor: (client, file) => editorRequests?.prepare(client, file) ?? Promise.resolve(false),
    webviewStorage: new EncryptedSecretStore(() => path.join(app.getPath('userData'), 'extension-webviews'), safeStorage),
    taskDiagnostics: groups => editorOverlays.taskDiagnostics(groups),
    workspace: localWorkspaceDir, activeFile: () => editorLayout.activeUri,
    allowProjectTasks: () => !safeModeService.active,
    host: extensionHost, trusted: () => !!localWorkspaceDir() && getWorkspaceTrustStatus().state === 'trusted',
    access: extensionFileSystem, fs: extensionFileSystemPort,
    activate: (owner, reason) => activationService.activate(owner, reason),
  });
  const treeBridge: TreeBridge = new TreeBridge(extensionHost, view => activationService.fire({ kind: 'view', view }));

  // The command registry the host publishes. It listens to the host's own
  // event stream rather than being pushed to, so a restart clears it without
  // anyone having to remember to.
  const commandDispatcher = new ExtensionCommandDispatcher({
    host: extensionHost,
    activation: activationService,
    onRegistryChanged: (commands) => send('ext:host:commands', commands),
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
    mounts.begin([]);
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
    extensionHealth.health.observe(event);
    if (event.type === 'state' && event.state.status !== 'running') {
      releaseHostResources();
    }
    if (event.type === 'separate-error' && event.generation === extensionHost.state.generation && hostSession.current) {
      const owner = event.extensionId;
      virtual.release(owner);
      mounts.release(owner);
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
  function pushHostSettings() {
    if (!hostSession.current || extensionHost.state.status !== 'running') return;
    const { configuration: values, scopes } = hostConfigurationSnapshot();
    void extensionHost
      .request('configuration.update', { values, scopes })
      .catch((err) => console.warn('[forge:ext-host] configuración no propagada:', err.message));
  }

  /** Activation metrics and failures of the live generation, for the UI. */
  function getExtensionActivationReport(): {
    metrics: ActivationMetric[];
    failures: ActivationFailure[];
  } {
    return { metrics: activationService.metrics(), failures: activationService.failures() };
  }

  /** Fires a workbench trigger (`onLanguage`, `onStartupFinished`). Never
   *  rejects: the user opening a file is not asking for an activation, and a
   *  broken extension must not surface as a failed file open. */
  async function fireExtensionActivation(
    trigger: { kind: 'startupFinished' } | { kind: 'workspaceSymbol' } | { kind: 'language'; language: string },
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
  async function fireWorkspaceContainsActivation(): Promise<void> {
    try {
      await activationService.fireWorkspaceContains();
    } catch (err) {
      console.warn('[forge:ext-host] workspaceContains falló:', (err as Error).message);
    }
  }

  /** Command ids the running generation can actually execute. The renderer
   *  needs this synchronously to decide whether a keystroke is consumed. */
  function getExtensionCommandRegistry(): CommandRegistration[] {
    return commandDispatcher.registered();
  }

  /** Runs an extension command, activating its owner on demand. */
  async function executeExtensionCommand(command: string, args: unknown[] = []): Promise<unknown> {
    await hostSession.settled();
    return commandDispatcher.execute(command, args);
  }

  function getExtensionHostState(): ExtensionHostState {
    return extensionHost.state;
  }

  function onExtensionHostEvent(
    listener: (event: ExtensionHostEvent) => void,
  ): () => void {
    return extensionHost.onEvent(listener);
  }

  /** Starts the host unless there is nothing it could ever run. Failure is
   *  reported, never thrown: a host that will not come up must not stop Forge
   *  from opening. */
  async function startExtensionHost(): Promise<ExtensionHostState> {
    try {
      return await hostSession.start();
    } catch (err) {
      console.warn('[forge:ext-host] no arrancó:', (err as Error).message);
      return extensionHost.state;
    }
  }

  function restartExtensionHost(reason = 'petición del usuario'): Promise<ExtensionHostState> {
    return hostSession.refresh(reason, true);
  }

  function stopExtensionHost(reason = 'cierre de Forge'): Promise<void> {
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
  async function syncExtensionHost(reason: string): Promise<void> {
    try {
      await hostSession.refresh(reason);
      await hostSession.settled();
    } catch (err) {
      // The install/trust decision was already persisted. Do not report a
      // failed installation simply because the separate host could not start.
      console.warn('[forge:ext-host] no se pudo actualizar:', (err as Error).message);
    }
  }

  function changeExtensionWorkspace(): Promise<void> {
    remotePermissions.clear();
    documentMirror.clear();
    editorLayout = { editors: [], activeUri: null };
    return syncExtensionHost('cambio de carpeta');
  }


  return {
    ...settings,
    ...packages,
    updateHostTheme,
    sshExecution,
    mountBridge,
    editorOverlays,
    extensionUiBridge,
    extensionHealth,
    languageBridge,
    fileOperation,
    syncExtensionEditors,
    configureExtensionEditors,
    prepareSave,
    syncExtensionDocument,
    configureExtensionRemoteFileSystem,
    resolveExtensionMessage,
    send,
    desktopFeatures,
    treeBridge,
    pushHostSettings,
    getExtensionActivationReport,
    fireExtensionActivation,
    fireWorkspaceContainsActivation,
    getExtensionCommandRegistry,
    executeExtensionCommand,
    getExtensionHostState,
    onExtensionHostEvent,
    startExtensionHost,
    restartExtensionHost,
    stopExtensionHost,
    syncExtensionHost,
    changeExtensionWorkspace,
  };
}

export type ExtensionRuntime = ReturnType<typeof createExtensionRuntime>;
