/** Shared RPC endpoint for the utility process, dedicated web workers and SSH hosts. */
import { themeState, type ThemeState } from '../extensions/domain/color-theme';
import { reviveCommandArguments } from './vscode-api/resource-uri';
import type { HostTreeRequest } from '../extensions/domain/trees';
import type { HostProviderQuery } from '../extensions/domain/providers';
import { hostMessages } from './host-messages';
import { descriptorsFrom, plainRecord, toDocumentState, toDocumentPatch, isEditorState, serializable } from './host-values';
import type { UiHostEvent } from '../extensions/domain/workbench-ui';
import {
  RPC_PROTOCOL_VERSION,
  RpcError,
  isRpcEnvelope,
} from '../extensions/domain/rpc-protocol';
import type {
  RpcEnvelope,
} from '../extensions/domain/rpc-protocol';
import type { ExtensionRuntime } from './extension-runtime';
import type { ExtensionRuntimeOptions } from './extension-runtime';
import type { CommandBridge } from './host-commands';
import { changedSettings } from './vscode-api/configuration';

export interface BootstrapResponderOptions {
  /** Monotonic-ish clock used for uptime; injected for tests. */
  now: () => number;
  nodeVersion: string;
  /** Called after `lifecycle.shutdown` has been answered. */
  exit: (code: number) => void;
  warn?: (message: string) => void;
  /** Sends a host-originated notification (logs, unsupported API reports).
   *  Absent in the pure unit tests, where nothing listens. */
  notify?: (envelope: RpcEnvelope) => void;
  /** Builds the runtime for a generation. Overridden in tests to load
   *  fixtures without touching the real module system. */
  createRuntime?: (options: RuntimeFactoryInput) => ExtensionRuntime;
}

export interface RuntimeFactoryInput {
  trusted: boolean;
  colorTheme?: ThemeState;
  scopes: () => Record<string, unknown>;
  apiVersion: string;
  workspacePath: string | null;
  documents: NonNullable<ExtensionRuntimeOptions['documents']>;
  editors: NonNullable<ExtensionRuntimeOptions['editors']>;
  log: ExtensionRuntimeOptions['log'];
  reportUnsupportedApi: ExtensionRuntimeOptions['reportUnsupportedApi'];
  commandBridge: CommandBridge;
  request: NonNullable<ExtensionRuntimeOptions['request']>;
  configuration: NonNullable<ExtensionRuntimeOptions['configuration']>;
  now: () => number;
}

type Responder = (message: unknown) => RpcEnvelope | null | Promise<RpcEnvelope | null>;

/**
 * Pure message handler: envelope in, envelope out (or null when there is
 * nothing to answer). May answer asynchronously — `lifecycle.activate` runs
 * extension code — which the transport side awaits before posting.
 */
export function createHostResponder(options: Required<Pick<BootstrapResponderOptions, 'createRuntime'>> & BootstrapResponderOptions): Responder {
  const startedAt = options.now();
  const warn = options.warn ?? ((message: string) => console.warn('[forge:host]', message));
  const createRuntime = options.createRuntime;
  let initialized = false;
  let runtime: ExtensionRuntime | null = null;
  let generation = 0;
  // Effective configuration, as main resolved it. Kept here (not fetched per
  // read) because `workspace.getConfiguration(...).get()` is synchronous.
  let configuration: Record<string, unknown> = {};
  let scopes: Record<string, unknown> = {};

  const { reply, fail, notify, log, extensionIdOf, parent, hostRequest, settle } =
    hostMessages(options, () => generation);

  const requireRuntime = (): ExtensionRuntime => {
    if (!runtime) {
      throw new RpcError('HOST_UNAVAILABLE', 'El host todavía no completó el handshake.');
    }
    return runtime;
  };

  return async (message: unknown): Promise<RpcEnvelope | null> => {
    if (!isRpcEnvelope(message)) {
      warn('mensaje descartado: no es un envelope válido');
      return null;
    }
    // Answers to the host's own requests settle their promise; everything
    // else that is not a request needs no reply.
    if (message.kind === 'response' || message.kind === 'error') {
      settle(message);
      return null;
    }
    if (message.kind !== 'request') return null;

    try {
      switch (message.method) {
        case 'lifecycle.initialize': {
          const payload = message.payload as
            | { protocol?: unknown; apiVersion?: unknown; extensions?: unknown;
                workspace?: unknown; configuration?: unknown; scopes?: unknown; trust?: unknown; documents?: unknown;
                editors?: unknown; colorTheme?: unknown }
            | null;
          if (!payload || typeof payload !== 'object'
            || payload.protocol !== RPC_PROTOCOL_VERSION) {
            return fail(message, new RpcError(
              'HOST_UNAVAILABLE',
              `Protocolo no soportado por el host: ${String(payload?.protocol)}.`,
            ));
          }

          generation = message.gen;
          const workspacePath = typeof payload.workspace === 'string' ? payload.workspace : null;
          configuration = plainRecord(payload.configuration);
          scopes = plainRecord(payload.scopes);
          const descriptors = descriptorsFrom(payload.extensions, warn);
          const documents = Array.isArray(payload.documents)
            ? payload.documents
              .filter((entry): entry is Record<string, unknown> => (
                entry !== null && typeof entry === 'object' && typeof (entry as { uri?: unknown }).uri === 'string'
              ))
              .map((entry) => toDocumentState(entry.uri as string, entry))
            : [];

          runtime = createRuntime({
            apiVersion: typeof payload.apiVersion === 'string' ? payload.apiVersion : '0.0.0',
            workspacePath,
            log,
            reportUnsupportedApi: (api, extensionId) => {
              notify('diagnostics.unsupportedApi', { api, extensionId }, extensionId);
            },
            // Registrations are notifications, not requests: the host has
            // already decided (a duplicate id throws locally), and main
            // vetoes by not loading the extension at all, never per command.
            // A request here would also nest inside `activate`, competing
            // with its own timeout.
            commandBridge: {
              register: (commandId, extensionId) => {
                notify('commands.register', { command: commandId, extensionId }, extensionId);
              },
              unregister: (commandId, extensionId) => {
                notify('commands.unregister', { command: commandId, extensionId }, extensionId);
              },
            },
            request: (method, payload, extensionId) => hostRequest(method, payload, extensionId),
            configuration: () => configuration,
            scopes: () => scopes,
            trusted: payload.trust === true,
            colorTheme: themeState(payload.colorTheme),
            documents,
            editors: {
              editors: Array.isArray((payload as { editors?: { editors?: unknown } }).editors?.editors)
                ? ((payload as { editors: { editors: unknown[] } }).editors.editors).filter(isEditorState)
                : [],
              activeUri: typeof (payload as { editors?: { activeUri?: unknown } }).editors?.activeUri === 'string'
                ? (payload as { editors: { activeUri: string } }).editors.activeUri
                : null,
            },
            now: options.now,
          });
          runtime.setExtensions(descriptors);
          initialized = true;

          return reply(message, 'response', {
            protocol: RPC_PROTOCOL_VERSION,
            nodeVersion: options.nodeVersion,
            ready: true,
            /** Echoed so main can tell a rejected descriptor from a dropped one. */
            loadable: descriptors.map((descriptor) => descriptor.id),
          });
        }
        case 'lifecycle.heartbeat': {
          if (!initialized) {
            return fail(message, new RpcError(
              'HOST_UNAVAILABLE',
              'El host todavía no completó el handshake.',
            ));
          }
          return reply(message, 'response', { ok: true, uptimeMs: options.now() - startedAt });
        }
        case 'lifecycle.activate': {
          const result = await parent.run(message.id, () => requireRuntime().activate(extensionIdOf(message)));
          return reply(message, 'response', result);
        }
        case 'documents.willSave': {
          const { uri, version, reason } = plainRecord(message.payload);
          const registry = requireRuntime().documents;
          const doc = typeof uri === 'string' && registry.get(uri);
          if (!doc || doc.version !== version || typeof reason !== 'number' || ![1, 2, 3].includes(reason))
            return reply(message, 'response', []);
          const groups = await registry.willSave.collect(doc, reason);
          return reply(message, 'response', groups);
        }
        case 'documents.sync': {
          // The renderer's view of the buffers, relayed by main. Each kind is
          // applied by the registry, which is what fires the extension-facing
          // events; the host never infers a lifecycle it was not told about.
          const payload = message.payload as
            | { kind?: unknown; document?: unknown; uri?: unknown }
            | null;
          const kind = payload && typeof payload === 'object' ? payload.kind : undefined;
          const runtime = requireRuntime();
          const state = plainRecord(payload?.document) as Record<string, unknown>;
          const uri = typeof payload?.uri === 'string'
            ? payload.uri
            : typeof state.uri === 'string' ? state.uri : '';

          if (!uri) {
            throw new RpcError('INVALID_PAYLOAD', '"documents.sync" requiere una uri.');
          }

          switch (kind) {
            case 'open':
              runtime.documents.open(toDocumentState(uri, state));
              break;
            case 'change':
              runtime.documents.change(uri, toDocumentPatch(state));
              break;
            case 'save':
              runtime.documents.save(uri, toDocumentPatch(state));
              break;
            case 'close':
              runtime.documents.close(uri);
              break;
            default:
              throw new RpcError(
                'INVALID_PAYLOAD',
                `"documents.sync" no reconoce el tipo "${String(kind)}".`,
              );
          }
          return reply(message, 'response', { ok: true });
        }
        case 'languages.provide': {
          if (!message.extensionId) throw new RpcError('INVALID_PAYLOAD', 'Falta la extensión del proveedor.');
          const output = await requireRuntime().providers.provide(message.extensionId, message.payload as HostProviderQuery);
          return reply(message, 'response', output);
        }
        case 'languages.invoke': {
          const { handle, id } = message.payload as { handle: number; id: number };
          const result = await parent.run(message.id, () =>
            requireRuntime().providers.actions.invoke(message.extensionId ?? '', handle, id));
          return reply(message, 'response', result);
        }
        case 'languages.cancel': {
          const { requestId } = message.payload as { requestId: number };
          if (message.extensionId) requireRuntime().providers.cancel(message.extensionId, requestId);
          return reply(message, 'response', null);
        }
        case 'window.theme':
          requireRuntime().theme.change(message.payload);
          return reply(message, 'response', null);
        case 'features.event': {
          const result = await parent.run(message.id, () => requireRuntime().features.accept(
            message.extensionId ?? '', message.payload as { name: string; payload: unknown }));
          return reply(message, 'response', result ?? null);
        }
        case 'window.treeEvent': {
          const result = await parent.run(message.id, () =>
            requireRuntime().trees.accept(message.extensionId ?? '', message.payload as HostTreeRequest));
          return reply(message, 'response', result ?? null);
        }
        case 'window.uiEvent': {
          if (!message.extensionId) throw new RpcError('INVALID_PAYLOAD', 'Falta la extensión del control.');
          const result = await requireRuntime().acceptUiEvent(message.extensionId, message.payload as UiHostEvent);
          return reply(message, 'response', result ?? null);
        }
        case 'workspace.beforeOperation':
        case 'workspace.operation': {
          const body = message.payload as import('../extensions/domain/workspace-glob').FileOperation;
          if (typeof body?.path !== 'string' || !body.path || !(body.kind === 'create' || body.kind === 'delete' ||
            (body.kind === 'rename' && typeof body.target === 'string' && body.target))) {
            throw new RpcError('INVALID_PAYLOAD', 'Operación de archivo inválida.');
          }
          if (message.method === 'workspace.beforeOperation') {
            await parent.run(message.id, () => requireRuntime().beforeFileOperation(body));
          } else requireRuntime().fileEvents.accept(body);
          return reply(message, 'response', { ok: true });
        }
        case 'workspace.files.changed': {
          const body = message.payload as { id?: unknown; kind?: unknown; uri?: unknown } | null;
          if (!message.extensionId || typeof body?.id !== 'string' || typeof body.uri !== 'string'
            || (body.kind !== 'create' && body.kind !== 'change' && body.kind !== 'delete')) {
            throw new RpcError('INVALID_PAYLOAD', 'Evento de watcher inválido.');
          }
          requireRuntime().acceptWorkspaceFileEvent(message.extensionId, {
            id: body.id, kind: body.kind, uri: body.uri,
          });
          return reply(message, 'response', { ok: true });
        }
        case 'editors.sync': {
          // The renderer sends the whole layout: there are a handful of
          // editors, and reconciling a list is easier to get right than a
          // stream of moves.
          const payload = message.payload as { editors?: unknown; activeUri?: unknown } | null;
          const editors = Array.isArray(payload?.editors)
            ? payload.editors.filter(isEditorState)
            : [];
          requireRuntime().editors.sync(
            editors,
            typeof payload?.activeUri === 'string' ? payload.activeUri : null,
          );
          return reply(message, 'response', { ok: true, editors: editors.length });
        }
        case 'configuration.update': {
          // Main owns precedence (default < override < user < workspace) and
          // ships the resolved values; the host never merges scopes itself.
          const payload = message.payload as { values?: unknown; scopes?: unknown } | null;
          const values = plainRecord(payload?.values);
          const details = plainRecord(payload?.scopes);
          const keys = [...new Set([...changedSettings(configuration, values), ...changedSettings(scopes, details)])];
          configuration = values;
          scopes = details;
          requireRuntime().acceptConfiguration(keys);
          return reply(message, 'response', { ok: true, keys: Object.keys(configuration).length });
        }
        case 'commands.execute': {
          const payload = message.payload as { command?: unknown; args?: unknown } | null;
          const command = payload && typeof payload === 'object' ? payload.command : undefined;
          if (typeof command !== 'string' || !command) {
            throw new RpcError('INVALID_PAYLOAD', '"commands.execute" requiere { command: string }.');
          }
          const args = reviveCommandArguments(payload?.args);
          const result = await parent.run(message.id, () => requireRuntime().executeCommand(command, args));
          // Only serializable results cross the wire; anything else is
          // dropped with a note rather than crashing the message pump on
          // the way out.
          return reply(message, 'response', { command, result: serializable(result, warn, command) });
        }
        case 'lifecycle.deactivate': {
          const id = extensionIdOf(message);
          await requireRuntime().deactivate(id);
          return reply(message, 'response', { id, status: 'inactive' });
        }
        case 'lifecycle.shutdown': {
          // Extensions get their `deactivate()` before the process goes away;
          // failures there must not stop the shutdown from being answered.
          try {
            await runtime?.deactivateAll();
          } catch (err) {
            warn(`deactivateAll falló: ${err instanceof Error ? err.message : String(err)}`);
          }
          const answer = reply(message, 'response', { ok: true });
          options.exit(0);
          return answer;
        }
        default:
          return fail(message, new RpcError(
            'UNSUPPORTED_API',
            `"${message.method}" todavía no está implementado en el Extension Host.`,
          ));
      }
    } catch (err) {
      // Every failure leaves as a typed error envelope: the host never lets an
      // exception escape into the message pump, where it would look like a
      // hang to main and burn a heartbeat budget.
      return fail(message, err instanceof RpcError
        ? err
        : new RpcError('ACTIVATION_FAILED', err instanceof Error ? err.message : String(err)));
    }
  };
}
