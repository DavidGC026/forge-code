import { editorCommands, isEditorCommand } from '../extensions/domain/editor-commands';
/**
 * Loading and activation of extension code, host side.
 *
 * This is the module that finally executes third-party code, so every
 * decision here is about containment:
 *
 * - Nothing loads until `initialize` handed over a descriptor for it. An
 *   `activate` for an unknown id is an error, not a lazy lookup on disk.
 * - `activate()` runs **once per generation**; concurrent requests share the
 *   in-flight promise (design §5), so a second `onCommand` while the first
 *   activation is still running waits instead of re-entering `activate`.
 * - A throwing `activate` fails *that* extension: it becomes `failed`, its
 *   subscriptions are disposed, and the host keeps serving everyone else
 *   (design §6, first row).
 * - Every collaborator that touches the world — `require`, the clock, the
 *   filesystem — is injected, which is what lets the whole lifecycle be
 *   tested with `node --test` and no Electron.
 */
import {
  RpcError,
} from '../extensions/domain/rpc-protocol';
import type { ExtensionHostDescriptor } from '../extensions/domain/rpc-protocol';
import {
  createOwnerIndex,
  describeEntryPointFailure,
  installVscodeModuleHook,
  resolveEntryPoint,
} from './module-loader';
import type { EntryPointResolverDeps, ModuleSystemLike } from './module-loader';
import { createExtensionContext, disposeSubscriptions } from './extension-context';
import type { ExtensionContext, MementoStore } from './extension-context';
import { createVscodeApi } from './vscode-api/facade';
import { createWorkspaceApi } from './vscode-api/workspace';
import { asExtension, currentExtension } from './owner';
import { submitEdit } from './submit-edit';
import { HostDecorations } from './decorations';
import { HostTheme } from './vscode-api/theme';
import { HostFeatures } from './features';
import { HostTrees } from './trees';
import { LanguageProviders } from './language-providers';
import { HostDiagnostics } from './vscode-api/diagnostics';
import { HostWindowUi } from './vscode-api/window-ui';
import type { UiHostEvent } from '../extensions/domain/workbench-ui';
import { resourcePath } from './vscode-api/resource-uri';
import type { WorkspaceFileEvent } from '../extensions/domain/workspace-glob';
import { Uri } from './vscode-api/primitives';
import { ExtensionDirectory, type ReadPackage } from './vscode-api/extensions';
import { TerminalVariables } from './vscode-api/terminal-environment';
import { WorkspaceFileEvents } from './vscode-api/file-events';
import { HostTabs } from './vscode-api/tab-groups';
import { OwnedEvents } from './vscode-api/owned-events';
import { NotebookRegistry } from './notebook-registry';
import { DocumentRegistry } from './document-registry';
import { EditorRegistry } from './editor-registry';
import type { EditorState } from './editor-registry';
import type { TextDocumentState } from './vscode-api/text-document';
import { HostCommandRegistry } from './host-commands';
import type { CommandBridge } from './host-commands';

export type ExtensionActivationStatus = 'inactive' | 'activating' | 'active' | 'failed';

export interface ExtensionActivationResult {
  id: string;
  status: ExtensionActivationStatus;
  /** Wall-clock cost of `activate()`, the seed of the 3.4 metrics. */
  durationMs: number;
  /** Keys of the object `activate()` returned, never the object itself: the
   *  exports API belongs to another extension's process boundary. */
  exports: string[];
}

export interface ExtensionRuntimeOptions {
  apiVersion: string;
  workspacePath: string | null;
  moduleSystem: ModuleSystemLike;
  /** `require`, injected: tests load fixtures without touching the real one. */
  loadModule: (entryPoint: string, directory: string) => unknown;
  readPackage?: ReadPackage;
  entryPointDeps: EntryPointResolverDeps;
  mementoStore: MementoStore;
  joinPath: (...segments: string[]) => string;
  now: () => number;
  log: (level: 'debug' | 'info' | 'warn' | 'error', message: string, extensionId?: string) => void;
  /** Feeds `diagnostics.unsupportedApi`; see design §10. */
  reportUnsupportedApi: (api: string, extensionId: string) => void;
  /** Publishes command registrations to main. Without one the host still
   *  works standalone — useful in tests — but nothing outside knows. */
  commandBridge?: CommandBridge;
  /** Asks main something and waits for the answer (`window.showMessage`).
   *  Absent in unit tests, where those APIs report as unavailable. */
  request?: (method: string, payload: unknown, extensionId: string) => Promise<unknown>;
  /** Effective configuration snapshot, kept in step by main. Read
   *  synchronously because `workspace.getConfiguration(...).get()` is
   *  synchronous in VS Code and extensions rely on that. */
  configuration?: () => Record<string, unknown>;
  scopes?: () => Record<string, unknown>;
  trusted?: boolean;
  colorTheme?: import('../extensions/domain/color-theme').ThemeState;
  /** Documents open in the workbench when this generation started. */
  documents?: TextDocumentState[];
  /** Editors open then, and which one had focus. */
  editors?: { editors: EditorState[]; activeUri: string | null };
}

interface LoadedExtension {
  descriptor: ExtensionHostDescriptor;
  status: ExtensionActivationStatus;
  context: ExtensionContext | null;
  module: { activate?: unknown; deactivate?: unknown } | null;
  exports: unknown;
  /** Shared while an activation is in flight (design §5). */
  pending: Promise<ExtensionActivationResult> | null;
  error: string | null;
}

export class ExtensionRuntime {
  private readonly options: ExtensionRuntimeOptions;
  private readonly loaded = new Map<string, LoadedExtension>();
  private readonly apis = new Map<string, unknown>();
  private readonly commands: HostCommandRegistry;
  private readonly events = new OwnedEvents();
  private readonly directory: ExtensionDirectory;
  private readonly tabs: HostTabs;
  readonly fileEvents = new WorkspaceFileEvents();
  private readonly windows = new Map<string, HostWindowUi>();
  private readonly workspaces = new Map<string, ReturnType<typeof createWorkspaceApi>>();
  /** Shared: a document is the same object for every extension, exactly as
   *  it is the same file. */
  readonly documents: DocumentRegistry;
  readonly notebooks: NotebookRegistry;
  private readonly diagnostics: HostDiagnostics;
  readonly providers: LanguageProviders;
  readonly theme: HostTheme;
  readonly features: HostFeatures;
  readonly trees: HostTrees;
  readonly decorations: HostDecorations;
  readonly editors: EditorRegistry;
  private uninstallHook: (() => void) | null = null;

  constructor(options: ExtensionRuntimeOptions) {
    this.options = options;
    this.directory = new ExtensionDirectory(this.events, id => this.activate(id), options.readPackage);
    this.theme = new HostTheme(options.colorTheme);
    // Command ids are global, so the registry is shared; ownership inside it
    // is per extension, which is what `deactivate` needs to unwind.
    this.commands = new HostCommandRegistry(options.commandBridge ?? {
      register: () => undefined,
      unregister: () => undefined,
    });
    this.documents = new DocumentRegistry(async (uri, version) => {
      const owner = currentExtension();
      if (!options.request || !owner || !this.loaded.get(owner)?.context) return false;
      const answer = await options.request('documents.save', { uri, version }, owner) as
        { saved?: unknown } | null;
      return answer?.saved === true;
    });
    this.notebooks = new NotebookRegistry(this.documents);
    this.diagnostics = new HostDiagnostics(
      uri => this.documents.openVersion(uri),
      (owner, data) => {
        void options.request?.('languages.diagnostics', data, owner).catch(() =>
          options.log('warn', 'No se pudo publicar la colección de diagnósticos.', owner));
      },
    );
    this.decorations = new HostDecorations((owner, change) => {
      void options.request?.('editors.decorations', change, owner).catch(() =>
        options.log('warn', 'No se pudieron actualizar las marcas del editor.', owner));
    });
    this.features = new HostFeatures({
      document: file => this.documents.get(file),
      send: async (owner, name, payload) => options.request?.('features.' + name, payload, owner),
      execute: (command, args) => this.commands.execute(command, args),
      owns: (owner, command) => this.commands.ownedBy(owner).includes(command),
      warn: (owner, text) => options.log('warn', text, owner),
    }, options.trusted === true, options.workspacePath, {
      descriptor: owner => this.loaded.get(owner)?.descriptor,
      file: () => this.editors.activeTextEditor?.document.fileName,
    }, this.notebooks);
    this.trees = new HostTrees({
      reveal: async (owner, event) => options.request?.('window.revealTree', event, owner),
      send: async (owner, change) => options.request?.('window.tree', change, owner),
      execute: (command, args) => this.commands.execute(command, args),
      owns: (owner, command) => this.commands.ownedBy(owner).includes(command),
      warn: (owner, text) => options.log('warn', text, owner),
    });
    this.providers = new LanguageProviders({
      documents: this.documents,
      execute: (id, args) => this.commands.execute(id, args),
      diagnostics: uri => this.diagnostics.forUri(uri),
      apply: async (owner, payload) => {
        if (!options.request || !this.loaded.get(owner)?.context) return false;
        const result = await submitEdit(this.documents, owner, payload, options.request);
        return result?.applied === true;
      },
      send: async (owner, change) => {
        if (!options.request) throw new RpcError('HOST_UNAVAILABLE', 'Falta conexión con Forge.');
        return options.request('languages.register', change, owner);
      },
      languages: async () => options.request
        ? await options.request('languages.ids', {}, currentExtension() ?? '') as string[]
        : [...new Set(this.documents.textDocuments.map(document => document.languageId))],
      warn: (owner, message) => options.log('warn', message, owner),
    });
    if (options.documents?.length) this.documents.reset(options.documents);
    this.tabs = new HostTabs(this.documents);
    this.editors = new EditorRegistry(this.documents, {
      layout: (items, active) => this.tabs.sync(items, active),
      setDecorations: (doc, type, ranges) => this.decorations.set(doc, type, ranges),
      // `editor.edit()` and `workspace.applyEdit` share one path, so the
      // version check cannot be skipped through the shorter one.
      applyEdit: async (edit) => {
        const owner = currentExtension();
        if (!options.request || !owner || !this.loaded.get(owner)?.context) return false;
        const payload = edit.serialize((uri) => this.documents.openVersion(uri));
        const answer = await submitEdit(this.documents, owner, payload, options.request);
        return answer?.applied === true;
      },
    });
    if (options.editors) {
      this.editors.sync(options.editors.editors, options.editors.activeUri);
    }
  }

  /** Runs a command registered by an extension. This is the main → host
   *  half of `commands.execute`; the host → main half is the bridge. */
  executeCommand(commandId: string, args: unknown[] = []): Promise<unknown> {
    return this.commands.execute(commandId, args);
  }

  /** Ids currently registered, for diagnostics and the handshake echo. */
  registeredCommands(): string[] {
    return this.commands.ids();
  }

  /** Publishes the descriptor set of this generation and arms the loader.
   *  Called once, from `lifecycle.initialize`. */
  setExtensions(descriptors: ExtensionHostDescriptor[]): void {
    for (const ui of this.windows.values()) void ui.dispose();
    this.windows.clear();
    this.events.release();
    this.decorations.release();
    this.features.release();
    this.trees.release();
    this.providers.release();
    this.notebooks.release();
    for (const workspace of this.workspaces.values()) void workspace.dispose();
    this.workspaces.clear();
    this.uninstallHook?.();
    this.loaded.clear();
    this.apis.clear();

    for (const descriptor of descriptors) {
      this.loaded.set(descriptor.id, {
        descriptor,
        status: 'inactive',
        context: null,
        module: null,
        exports: undefined,
        pending: null,
        error: null,
      });
    }

    this.directory.reset(this.loaded.values());
    // Nothing to load means nothing to intercept: a generation with no
    // activatable extensions leaves the module system untouched.
    if (descriptors.length === 0) return;

    this.uninstallHook = installVscodeModuleHook({
      moduleSystem: this.options.moduleSystem,
      ownerIndex: createOwnerIndex(descriptors),
      apiFor: (extensionId) => this.apiFor(extensionId),
      onOrphanRequire: (filename) => {
        this.options.log(
          'warn',
          `require("vscode") desde código sin dueño: ${filename ?? 'origen desconocido'}`,
        );
      },
    });
  }

  statusOf(id: string): ExtensionActivationStatus | null {
    return this.loaded.get(id)?.status ?? null;
  }

  /** Idempotent per generation: an already active extension resolves with its
   *  current result and `activate()` is not called again. */
  activate(id: string): Promise<ExtensionActivationResult> {
    const entry = this.loaded.get(id);
    if (!entry) {
      return Promise.reject(new RpcError(
        'INVALID_PAYLOAD',
        `"${id}" no forma parte de esta generación del host.`,
      ));
    }
    if (entry.pending) return entry.pending;
    if (entry.status === 'active') {
      return Promise.resolve(this.resultFor(entry, 0));
    }
    if (entry.status === 'failed') {
      return Promise.reject(new RpcError(
        'ACTIVATION_FAILED',
        entry.error ?? `"${id}" falló al activarse en esta generación.`,
      ));
    }

    entry.status = 'activating';
    const started = this.options.now();
    const pending = asExtension(id, () => this.runActivation(entry, started))
      .finally(() => {
        entry.pending = null;
      });
    entry.pending = pending;
    return pending;
  }

  private async runActivation(
    entry: LoadedExtension,
    started: number,
  ): Promise<ExtensionActivationResult> {
    const { descriptor } = entry;
    try {
      const resolution = resolveEntryPoint(descriptor, this.options.entryPointDeps);
      if (!resolution.ok) {
        throw new RpcError(
          'ACTIVATION_FAILED',
          describeEntryPointFailure(resolution.failure, descriptor),
        );
      }

      // The context exists before the module is loaded: an extension may call
      // `require('vscode')` at import time, and its facade must already be
      // attributable to it.
      const environment = this.options.trusted && this.options.workspacePath && this.options.request &&
        descriptor.target === 'node' && !this.options.workspacePath.startsWith('ssh://')
        ? new TerminalVariables(entries => {
          void this.options.request!('features.environment', entries, descriptor.id).catch(() => undefined);
        }, this.options.workspacePath) : undefined;
      const context = createExtensionContext({
        environment,
        descriptor,
        store: this.options.mementoStore,
        requestSecret: this.options.request && (operation => this.options.request!(
          'storage.secrets', operation, descriptor.id,
        )),
        joinPath: this.options.joinPath,
        onError: (err) => this.options.log(
          'warn',
          `almacenamiento de "${descriptor.id}": ${errorMessage(err)}`,
          descriptor.id,
        ),
      });
      context.extension = this.directory.get(descriptor.id)!;
      entry.context = context;
      this.windows.get(descriptor.id)?.resume();
      this.workspaces.get(descriptor.id)?.resume();

      if (descriptor.virtualFiles) await this.features.mounts.listen(descriptor.id);
      const loaded = this.options.loadModule(resolution.entryPoint, descriptor.dir);
      const module = (loaded instanceof Promise ? await loaded : loaded) as LoadedExtension['module'];
      entry.module = module ?? null;

      if (module && typeof module.activate === 'function') {
        // `await` covers both shapes: VS Code allows a sync or async activate.
        entry.exports = await (module.activate as (ctx: ExtensionContext) => unknown)(context);
      } else {
        // Legal and common for declarative-only extensions with a `main`.
        this.options.log(
          'debug',
          `"${descriptor.id}" no exporta activate(); se considera activa sin trabajo.`,
          descriptor.id,
        );
        entry.exports = undefined;
      }

      entry.status = 'active';
      entry.error = null;
      return this.resultFor(entry, this.options.now() - started);
    } catch (err) {
      entry.status = 'failed';
      entry.error = errorMessage(err);
      // Anything the extension registered before throwing is released here:
      // a half-activated extension holding live disposables is worse than a
      // failed one.
      if (entry.context) {
        disposeSubscriptions(entry.context, (disposeErr) => this.options.log(
          'warn',
          `dispose tras activación fallida de "${descriptor.id}": ${errorMessage(disposeErr)}`,
          descriptor.id,
        ));
      }
      // Commands registered before the throw would otherwise stay visible in
      // the palette, pointing at an extension that never finished loading.
      this.commands.disposeOwner(descriptor.id);
      await this.disposeExtensionResources(descriptor.id);
      entry.context = null;
      entry.module = null;
      this.options.log('error', `activación fallida: ${entry.error}`, descriptor.id);
      throw err instanceof RpcError
        ? err
        : new RpcError('ACTIVATION_FAILED', entry.error, { extensionId: descriptor.id });
    }
  }

  /**
   * Runs the module's `deactivate()` and disposes its subscriptions. Both
   * halves run even if the first throws: the extension gets its chance to
   * clean up, but its failure cannot leak the disposables it registered.
   */
  async deactivate(id: string): Promise<void> {
    const entry = this.loaded.get(id);
    if (entry?.pending) await entry.pending.catch(() => undefined);
    if (!entry || entry.status !== 'active') return;

    const { module, context } = entry;
    entry.status = 'inactive';
    entry.module = null;
    entry.context = null;
    entry.exports = undefined;

    try {
      if (module && typeof module.deactivate === 'function') {
        await asExtension(id, () => (module.deactivate as () => unknown)());
      }
    } catch (err) {
      this.options.log('warn', `deactivate() lanzó: ${errorMessage(err)}`, id);
    } finally {
      if (context) {
        disposeSubscriptions(context, (err) => this.options.log(
          'warn',
          `dispose de subscriptions: ${errorMessage(err)}`,
          id,
        ));
      }
      // Whatever the extension forgot to dispose goes now: an unregistered
      // command is recoverable, a command whose handler is gone is not.
      this.commands.disposeOwner(id);
      await this.disposeExtensionResources(id);
    }
  }

  /** Shutdown path: deactivates everything active, then unhooks `require`. */
  async deactivateAll(): Promise<void> {
    for (const id of [...this.loaded.keys()]) {
      await this.deactivate(id);
    }
    for (const id of [...this.workspaces.keys()]) await this.disposeExtensionResources(id);
    this.workspaces.clear();
    for (const ui of this.windows.values()) await ui.dispose();
    this.windows.clear();
    this.uninstallHook?.();
    this.uninstallHook = null;
    this.directory.reset([]);
    this.theme.dispose();
    this.diagnostics.dispose();
    this.fileEvents.dispose();
    this.tabs.dispose();
    this.editors.dispose();
    this.documents.dispose();
  }

  /** One facade per extension, memoised: the identity behind `Disposable`s
   *  and storage must not change between two `require('vscode')` calls. */
  private apiFor(extensionId: string): unknown {
    const cached = this.apis.get(extensionId);
    if (cached) return cached;
    const api = createVscodeApi({
      extensionId,
      apiVersion: this.options.apiVersion,
      workspacePath: this.options.workspacePath,
      reportUnsupported: (apiName, owner) => this.options.reportUnsupportedApi(apiName, owner),
      implemented: {
        ...this.features.api(extensionId),
        commands: this.commandsApiFor(extensionId),
        extensions: this.directory.api(extensionId),
        languages: {
          ...this.diagnostics.api(extensionId), ...this.providers.api(extensionId),
          createLanguageStatusItem: this.uiFor(extensionId).status.createLanguageStatusItem,
        },
        env: {
          ...this.features.uris.env(extensionId), clipboard: this.uiFor(extensionId).clipboard,
          remoteName: this.loaded.get(extensionId)?.descriptor.target === 'ssh' ||
            this.options.workspacePath?.startsWith('ssh://') ? 'ssh-remote' : undefined,
        },
        window: this.windowApiFor(extensionId),
        workspace: this.workspaceApiFor(extensionId),
      },
    });
    this.apis.set(extensionId, api);
    return api;
  }

  /**
   * The `vscode.commands` members implemented in this increment, bound to
   * one extension so registrations are attributable without the caller
   * having to say who it is. Everything else in the namespace keeps
   * answering `UNSUPPORTED_API`.
   */
  private commandsApiFor(extensionId: string): Record<string, unknown> {
    return {
      registerCommand: (
        commandId: string,
        handler: (...args: unknown[]) => unknown,
        thisArg?: unknown,
      ) => this.commands.register(extensionId, commandId, handler, thisArg),

      executeCommand: async (commandId: string, ...args: unknown[]) => {
        if (commandId === 'vscode.openWith' && this.features.webviews) return this.features.webviews.custom.openWith(extensionId, args);
        if (commandId === 'setContext') return this.uiFor(extensionId).setContext(args[0], args[1]);
        if (this.commands.has(commandId)) return this.commands.execute(commandId, args);
        if (isEditorCommand(commandId) && this.options.request) {
          if (!this.options.trusted || !this.loaded.get(extensionId)?.context)
            throw new RpcError('CANCELLED', 'El comando requiere una extensión activa y una carpeta de confianza.');
          if (await this.options.request('editors.command', { command: commandId }, extensionId) === true) return;
          throw new RpcError('CANCELLED', 'El comando no se pudo ejecutar en esta ventana.');
        }
        this.options.reportUnsupportedApi('commands.executeCommand', extensionId);
        throw new RpcError(
          'COMMAND_NOT_FOUND',
          `"${commandId}" no está disponible en esta ventana ni registrado por una extensión.`,
        );
      },

      getCommands: async () => ['setContext', 'vscode.openWith', ...this.commands.ids(),
        ...(this.options.trusted && this.options.request ? editorCommands : [])],
    };
  }

  private uiFor(owner: string): HostWindowUi {
    let ui = this.windows.get(owner);
    if (!ui) {
      ui = new HostWindowUi(async operation => {
        if (!this.options.request) throw new RpcError('HOST_UNAVAILABLE', 'Forge no tiene ventana.');
        return this.options.request('window.ui', operation, owner);
      }, reason => this.options.log('warn', reason, owner), {
        owner, editors: this.editors,
        execute: (id, ...args) => this.commands.execute(id, args),
      });
      this.windows.set(owner, ui);
    }
    return ui;
  }

  acceptUiEvent(owner: string, event: UiHostEvent) {
    return this.windows.get(owner)?.accept(event);
  }

  private windowApiFor(extensionId: string): Record<string, unknown> {
    const show = (severity: 'info' | 'warn' | 'error') =>
      async (message: string, ...rest: unknown[]): Promise<string | undefined> => {
        // VS Code's overload: `(message, options?, ...items)`. Detecting the
        // options object by shape is what keeps both call styles working.
        const [first] = rest;
        const hasOptions = first !== null && typeof first === 'object' && !Array.isArray(first);
        const options = hasOptions ? first as { modal?: boolean } : undefined;
        const items = (hasOptions ? rest.slice(1) : rest).filter(
          (item): item is string => typeof item === 'string',
        );

        if (!this.options.request) {
          this.options.reportUnsupportedApi(`window.show${severity}Message`, extensionId);
          throw new RpcError(
            'UNSUPPORTED_API',
            'El host no puede mostrar mensajes sin conexión con Forge.',
          );
        }
        const answer = await this.options.request('window.showMessage', {
          severity,
          message: String(message),
          items,
          modal: Boolean(options?.modal),
        }, extensionId);
        const selected = (answer as { selected?: unknown } | null)?.selected;
        return typeof selected === 'string' ? selected : undefined;
      };

    const editors = this.editors;
    const theme = this.theme;
    const ui = this.uiFor(extensionId);
    const notebookEditors = this.features.books!.editors;
    const terminals = this.features.terminals?.api(extensionId);
    return {
      tabGroups: this.tabs.api(extensionId, this.events, async (uri, version, viewColumn) => {
        if (!this.options.trusted || !this.options.request || !this.loaded.get(extensionId)?.context) return false;
        return await this.options.request('editors.close', { uri, version, viewColumn }, extensionId) === true;
      }),
      ...notebookEditors.api(extensionId),
      get activeNotebookEditor() { return notebookEditors.active; },
      get visibleNotebookEditors() { return notebookEditors.visible; },
      ...terminals,
      get terminals() { return terminals?.terminals ?? []; },
      get activeTerminal() { return terminals?.activeTerminal; },
      ...this.features.webviews?.api(extensionId),
      ...this.features.uris.window(extensionId),
      ...this.trees.api(extensionId),
      get activeColorTheme() { return theme.current; },
      onDidChangeActiveColorTheme: this.events.wrap(extensionId, theme.onChange),
      createTextEditorDecorationType: (options: import('../extensions/domain/decorations').MarkOptions) =>
        this.decorations.create(extensionId, options),
      createStatusBarItem: ui.status.createStatusBarItem,
      setStatusBarMessage: ui.status.setStatusBarMessage,
      createOutputChannel: ui.createOutputChannel,
      createInputBox: ui.createInputBox,
      createQuickPick: ui.createQuickPick,
      showQuickPick: ui.showQuickPick,
      showInputBox: ui.showInputBox,
      withProgress: ui.withProgress,
      showInformationMessage: show('info'),
      showWarningMessage: show('warn'),
      showErrorMessage: show('error'),

      // Editors are workbench state: shared objects, per-extension
      // subscriptions.
      get activeTextEditor() {
        return editors.activeTextEditor;
      },
      get visibleTextEditors() {
        return editors.visibleTextEditors;
      },
      onDidChangeActiveTextEditor: this.events.wrap(extensionId, editors.onDidChangeActiveTextEditor),
      onDidChangeTextEditorOptions: this.events.wrap(extensionId, editors.onDidChangeTextEditorOptions),
      onDidChangeTextEditorSelection: this.events.wrap(extensionId, editors.onDidChangeTextEditorSelection),
      onDidChangeVisibleTextEditors: this.events.wrap(extensionId, editors.onDidChangeVisibleTextEditors),

      showTextDocument: async (
        target: { fsPath?: string; uri?: { fsPath?: string } } | string,
        placement?: number | { preserveFocus?: boolean; viewColumn?: number; selection?: unknown },
        keepFocus?: boolean,
      ) => {
        // `(document, column, preserveFocus)` is the older overload.
        const options = typeof placement === 'object' ? placement : { viewColumn: placement, preserveFocus: keepFocus };
        const resource = typeof target === 'string' ? target : target?.uri ?? target;
        const uri = typeof resource === 'string' ? resource
          : resource instanceof Uri ? resourcePath(resource) : resource?.fsPath ?? '';
        if (!uri) {
          throw new RpcError('INVALID_PAYLOAD', 'showTextDocument requiere un documento.');
        }
        if (!this.options.request) {
          this.options.reportUnsupportedApi('window.showTextDocument', extensionId);
          throw new RpcError(
            'UNSUPPORTED_API',
            'El host no puede mostrar documentos sin conexión con Forge.',
          );
        }
        const result = await this.options.request('editors.show', {
          uri,
          // Honoured by the renderer: an extension showing a document in the
          // background must not steal the user's caret.
          preserveFocus: options?.preserveFocus === true,
          ...(options?.viewColumn !== undefined && { viewColumn: options.viewColumn }),
        }, extensionId);

        // The editor exists once the renderer answered and its sync arrived;
        // returning the known one keeps `showTextDocument` usable as the
        // `TextEditor` factory extensions treat it as.
        const editor = editors.visibleTextEditors.find((editor) => editor.document.fileName === uri);
        if (!editor || !(result as { shown?: boolean })?.shown) {
          throw new RpcError('HOST_UNAVAILABLE', 'No se pudo mostrar el documento solicitado.');
        }
        return editor;
      },
    };
  }

  private workspaceApiFor(extensionId: string) {
    const workspace = createWorkspaceApi(this.options, this.documents, extensionId, this.notebooks, this.events, this.features.mounts);
    Object.assign(workspace.api, this.fileEvents.api(extensionId, this.events), this.features.books!.workspace(extensionId), this.features.virtual.workspace(extensionId),
      this.features.mounts.workspace(extensionId));
    this.workspaces.set(extensionId, workspace);
    return workspace.api;
  }

  acceptConfiguration(keys: string[], languages?: Map<string, string[]>) {
    for (const workspace of this.workspaces.values()) workspace.settings.changed(keys, languages);
  }

  private resultFor(entry: LoadedExtension, durationMs: number): ExtensionActivationResult {
    return {
      id: entry.descriptor.id,
      status: entry.status,
      durationMs,
      exports: entry.exports && typeof entry.exports === 'object'
        ? Object.keys(entry.exports as object)
        : [],
    };
  }

  beforeFileOperation(event: import('../extensions/domain/workspace-glob').FileOperation) {
    return this.fileEvents.before(event, (owner, edit) => {
      const workspace = this.workspaces.get(owner);
      if (!workspace || !this.options.trusted || !this.loaded.get(owner)?.context) return Promise.resolve(false);
      return workspace.api.applyEdit(edit);
    });
  }

  acceptWorkspaceFileEvent(owner: string, event: WorkspaceFileEvent): void {
    this.workspaces.get(owner)?.files.accept(event);
  }

  private async disposeExtensionResources(owner: string): Promise<void> {
    this.events.release(owner);
    this.decorations.release(owner);
    this.features.release(owner);
    this.trees.release(owner);
    this.providers.release(owner);
    this.notebooks.release(owner);
    this.diagnostics.release(owner);
    await this.windows.get(owner)?.dispose();
    await this.workspaces.get(owner)?.dispose();
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
