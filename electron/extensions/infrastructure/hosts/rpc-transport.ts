import { methodFamily, type RpcEnvelope, type RpcLogEntry } from '../../domain/rpc-protocol';

/**
 * Byte pipe the broker talks through. Deliberately not `MessagePortMain`:
 * the broker must be testable with a fake transport and reusable by a remote
 * host, so Electron only appears in the adapter that builds one of these.
 */
export interface RpcTransport {
  send(envelope: RpcEnvelope): void;
  /** Subscribes to raw incoming messages. Returns the unsubscribe. */
  onMessage(listener: (message: unknown) => void): () => void;
  close(): void;
}

/** Injected clock and timers so tests never wait in real time. */
export interface RpcTimers {
  now(): number;
  setTimer(handler: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

export const systemTimers: RpcTimers = {
  now: () => Date.now(),
  setTimer: (handler, delayMs) => setTimeout(handler, delayMs),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Fallback when neither the method nor its family declares a timeout. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;

/** Per-family budgets (design §3.4). */
export const FAMILY_TIMEOUTS_MS: Readonly<Record<string, number>> = {
  lifecycle: 10_000,
  commands: 5_000,
  configuration: 2_000,
  window: 5_000,
  diagnostics: 1_000,
};

/** Method budgets that differ from their family's. */
export const METHOD_TIMEOUTS_MS: Readonly<Record<string, number>> = {
  'lifecycle.activate': 10_000,
  'lifecycle.deactivate': 3_000,
  'lifecycle.shutdown': 3_000,
  // Must expire well inside the heartbeat interval, or a hung host would be
  // detected several beats late.
  'lifecycle.heartbeat': 2_000,
  'commands.execute': 5_000,
};

/** Method override > family budget > global default. */
export function resolveTimeoutMs(
  method: string,
  overrides?: Readonly<Record<string, number>>,
): number {
  const override = overrides?.[method] ?? overrides?.[methodFamily(method)];
  if (typeof override === 'number' && override > 0) return override;
  const declared = METHOD_TIMEOUTS_MS[method] ?? FAMILY_TIMEOUTS_MS[methodFamily(method)];
  return typeof declared === 'number' ? declared : DEFAULT_REQUEST_TIMEOUT_MS;
}

export type RpcDropReason =
  /** Structurally invalid message. */
  | 'malformed'
  /** Belongs to a previous host generation (design §1.3). */
  | 'stale-generation'
  /** Response whose request is no longer pending (timed out, cancelled). */
  | 'unknown-response'
  /** Log line over the per-extension rate limit (design §3.4). */
  | 'log-rate-exceeded';

export type RpcBrokerEvent =
  | { type: 'notification'; envelope: RpcEnvelope }
  | { type: 'logs'; entries: RpcLogEntry[] }
  | { type: 'request-timeout'; method: string; extensionId: string | null }
  | { type: 'dropped'; reason: RpcDropReason; method: string };

/** Handles host → main requests. Returning nothing answers with `null`. */
export type RpcRequestHandler = (envelope: RpcEnvelope) => Promise<unknown> | unknown;

export interface RpcBrokerOptions {
  transport: RpcTransport;
  /** Generation this broker speaks for; other generations are discarded. */
  generation: number;
  timers?: RpcTimers;
  /** Per-method or per-family timeout overrides. */
  timeouts?: Readonly<Record<string, number>>;
  onRequest?: RpcRequestHandler;
  onEvent?: (event: RpcBrokerEvent) => void;
  /** Aggregation window for `diagnostics.log`. */
  logFlushIntervalMs?: number;
  /** Lines per extension and second before the batch is trimmed. */
  logRateLimitPerSecond?: number;
  warn?: (message: string) => void;
}
