/**
 * Wire vocabulary shared by both ends of the Extension Host channel: the
 * envelope, its error codes and the guards that validate anything arriving
 * from the other side. It lives in the domain because the application port
 * and the infrastructure broker must agree on it without either depending
 * on the other (architecture §4, "inversión de dependencias").
 */

/** Protocol version negotiated in the handshake (design §3.2). */
export const RPC_PROTOCOL_VERSION = 1;
export const RPC_PENDING_LIMIT = 2048;

/** Responses may omit the optional owner for protocol v1, but an explicit
 * one must match the request, as must the method in either direction. */
export function matchesResponse(reply: RpcEnvelope, request: { method: string; extensionId?: string | null }) {
  return reply.method === request.method && (reply.extensionId === undefined || reply.extensionId === request.extensionId);
}

export function interactiveRequest(method: string, payload: unknown) {
  if (method === 'features.debug') {
    const hook = payload as { kind?: string; before?: unknown };
    return hook?.kind === 'reserve' && typeof hook.before === 'string' && !!hook.before;
  }
  if (method === 'workspace.applyEdit') return !!(payload as { rename?: unknown })?.rename;
  if (method === 'window.ui') return ['question', 'progress.start', 'clipboard'].includes(
    (payload as { op?: string })?.op ?? '');
  return method === 'window.showMessage' || method === 'features.openExternal' || method === 'features.auth.choose';
}

export type RpcMessageKind = 'request' | 'response' | 'event' | 'error';

/** Single versioned envelope for both directions (design §3.1). */
export interface RpcEnvelope {
  v: typeof RPC_PROTOCOL_VERSION;
  /** Host generation; envelopes from an older one are discarded. */
  gen: number;
  /** Correlation id, monotonic per sender; 0 in notifications. */
  id: number;
  kind: RpcMessageKind;
  /** `lifecycle.activate`, `commands.execute`, … */
  method: string;
  /** Owning extension, when the method has one. */
  extensionId?: string;
  /** Main request that is waiting for this host-side interaction. */
  parentId?: number;
  payload: unknown;
}

export type RpcErrorCode =
  | 'UNSUPPORTED_API'
  | 'ACTIVATION_FAILED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'HOST_UNAVAILABLE'
  | 'INVALID_PAYLOAD'
  /** The id reached the right side but nothing there answers to it. Distinct
   *  from `UNSUPPORTED_API`, which means Forge does not implement the API at
   *  all: this one is about a command that exists nowhere, right now. */
  | 'COMMAND_NOT_FOUND';

/** Serializable error body carried by `kind: 'error'` envelopes. */
export interface RpcErrorPayload {
  code: RpcErrorCode;
  message: string;
  data?: unknown;
}

const ERROR_CODES: readonly RpcErrorCode[] = [
  'UNSUPPORTED_API',
  'ACTIVATION_FAILED',
  'TIMEOUT',
  'CANCELLED',
  'HOST_UNAVAILABLE',
  'INVALID_PAYLOAD',
  'COMMAND_NOT_FOUND',
];

const MESSAGE_KINDS: readonly RpcMessageKind[] = ['request', 'response', 'event', 'error'];

/**
 * Typed RPC failure. `toPayload()` is the only thing that crosses the wire:
 * the stack stays in the local log and never reaches the UI (architecture §10).
 */
export class RpcError extends Error {
  readonly code: RpcErrorCode;
  readonly data: unknown;

  constructor(code: RpcErrorCode, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }

  toPayload(): RpcErrorPayload {
    return this.data === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, data: this.data };
  }

  /** Rebuilds an error received from the other side; unknown shapes degrade
   *  to `INVALID_PAYLOAD` instead of throwing inside the message pump. */
  static fromPayload(payload: unknown): RpcError {
    if (payload === null || typeof payload !== 'object') {
      return new RpcError('INVALID_PAYLOAD', 'Error sin cuerpo serializable.');
    }
    const body = payload as Partial<RpcErrorPayload>;
    const code = ERROR_CODES.includes(body.code as RpcErrorCode)
      ? (body.code as RpcErrorCode)
      : 'INVALID_PAYLOAD';
    const message = typeof body.message === 'string' && body.message
      ? body.message
      : `RPC error ${code}`;
    return new RpcError(code, message, body.data);
  }
}

export function isRpcErrorCode(value: unknown): value is RpcErrorCode {
  return typeof value === 'string' && ERROR_CODES.includes(value as RpcErrorCode);
}

/**
 * Structural validation of an incoming message. Everything that fails here
 * is answered with `INVALID_PAYLOAD` and never routed further (design §3.1,
 * "validación en el borde").
 */
export function isRpcEnvelope(value: unknown): value is RpcEnvelope {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const envelope = value as Partial<RpcEnvelope>;
  if (envelope.v !== RPC_PROTOCOL_VERSION) return false;
  if (!Number.isSafeInteger(envelope.gen) || (envelope.gen as number) < 0) return false;
  if (!Number.isSafeInteger(envelope.id) || (envelope.id as number) < 0) return false;
  if (!MESSAGE_KINDS.includes(envelope.kind as RpcMessageKind)) return false;
  if (typeof envelope.method !== 'string' || !envelope.method || envelope.method.length > 256 ||
      /[\u0000-\u0020\u007f]/.test(envelope.method)) return false;
  if (envelope.extensionId !== undefined && (typeof envelope.extensionId !== 'string' ||
      !envelope.extensionId || envelope.extensionId.length > 256 || /[\u0000-\u001f\u007f]/.test(envelope.extensionId))) return false;
  if (envelope.parentId !== undefined && (!Number.isSafeInteger(envelope.parentId) || envelope.parentId <= 0)) return false;
  // Requests and responses correlate by a non-zero id; notifications use 0.
  if (envelope.kind === 'event' && envelope.id !== 0) return false;
  if ((envelope.kind === 'request' || envelope.kind === 'response') && envelope.id === 0) {
    return false;
  }
  return true;
}

/** `lifecycle.activate` → `lifecycle`. Timeouts are configured per family. */
export function methodFamily(method: string): string {
  const separator = method.indexOf('.');
  return separator === -1 ? method : method.slice(0, separator);
}

/**
 * What main tells the host about one extension it may load (design §4).
 * Only what the loader needs: the identity, where it lives and the raw
 * `main` from the manifest. Contributions stay on the main side — the host
 * has no business knowing about themes or menus.
 */
export interface ExtensionHostDescriptor {
  virtualFiles?: boolean;
  target?: import('./host-placement').HostTarget;
  /** Initial snapshot for a host that cannot access local disk directly. */
  mementos?: Record<'global' | 'workspace', Record<string, unknown>>;
  id: string;
  version: string;
  /** Absolute install directory. The entrypoint may not resolve outside it. */
  dir: string;
  /** Raw `main` from the manifest; `null` for purely declarative extensions. */
  main: string | null;
  debuggers?: import('./debug').DebuggerContribution[];
  /** Sanitised per-extension storage roots, decided by main (security §7). */
  globalStoragePath: string;
  workspaceStoragePath: string | null;
  /** `production` in a packaged app, `development` when running from source. */
  extensionMode: 'production' | 'development' | 'test';
}

export function isExtensionHostDescriptor(value: unknown): value is ExtensionHostDescriptor {
  if (value === null || typeof value !== 'object') return false;
  const descriptor = value as Partial<ExtensionHostDescriptor>;
  return (
    (descriptor.target === undefined || ['node', 'web', 'ssh'].includes(descriptor.target))
    && typeof descriptor.id === 'string' && descriptor.id !== ''
    && typeof descriptor.version === 'string'
    && typeof descriptor.dir === 'string' && descriptor.dir !== ''
    && (descriptor.main === null || typeof descriptor.main === 'string')
    && typeof descriptor.globalStoragePath === 'string'
    && (descriptor.workspaceStoragePath === null
      || typeof descriptor.workspaceStoragePath === 'string')
    && (descriptor.extensionMode === 'production'
      || descriptor.extensionMode === 'development'
      || descriptor.extensionMode === 'test')
  );
}

export type RpcLogLevel = 'debug' | 'info' | 'warn' | 'error';

/** One aggregated `diagnostics.log` line (design §3.4). */
export interface RpcLogEntry {
  extensionId: string | null;
  level: RpcLogLevel;
  message: string;
  /** Broker clock at reception, not the host's. */
  at: number;
}
