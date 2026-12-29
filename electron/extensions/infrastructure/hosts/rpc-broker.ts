import { RpcLogBuffer } from './rpc-logs';
import { resolveTimeoutMs, systemTimers, type RpcTimers, type RpcBrokerEvent, type RpcBrokerOptions } from './rpc-transport';
export * from './rpc-transport';
import { interactiveRequest, RPC_PENDING_LIMIT, matchesResponse } from '../../domain/rpc-protocol';
import { UI_TIMEOUT } from '../../domain/workbench-ui';
import {
  RPC_PROTOCOL_VERSION,
  RpcError,
  isRpcEnvelope,
  methodFamily,
} from '../../domain/rpc-protocol';
import type {
  RpcEnvelope,
  RpcErrorCode,
  RpcLogEntry,
  RpcLogLevel,
} from '../../domain/rpc-protocol';

export {
  RPC_PROTOCOL_VERSION,
  RpcError,
  isRpcEnvelope,
  methodFamily,
};
export type {
  RpcEnvelope,
  RpcErrorCode,
  RpcLogEntry,
  RpcLogLevel,
};

interface PendingRequest {
  method: string;
  extensionId: string | null;
  timer: unknown;
  interactionLimit?: number;
  resolve: (value: unknown) => void;
  reject: (error: RpcError) => void;
}

/**
 * Correlates requests, enforces per-family timeouts, discards envelopes from
 * stale generations and aggregates the log firehose. It owns no process: the
 * transport is a collaborator, so the same broker serves the `utilityProcess`
 * host, an in-process double and (later) a remote host.
 */
export class RpcBroker {
  private readonly options: RpcBrokerOptions;
  private readonly timers: RpcTimers;
  private readonly warn: (message: string) => void;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly unsubscribe: () => void;
  private nextId = 1;
  private serving = 0;
  private readonly logs: RpcLogBuffer;
  private disposed = false;

  constructor(options: RpcBrokerOptions) {
    this.options = options;
    this.timers = options.timers ?? systemTimers;
    this.warn = options.warn ?? ((message) => console.warn('[forge:ext-host]', message));
    this.logs = new RpcLogBuffer(this.timers, options, event => this.emit(event));
    this.unsubscribe = options.transport.onMessage((message) => this.handleMessage(message));
  }

  get generation(): number {
    return this.options.generation;
  }

  /** Requests still waiting for a response; used by the host and by tests. */
  get pendingCount(): number {
    return this.pending.size;
  }

  /**
   * Sends a request and resolves with its payload. Always settles: either the
   * peer answers or the family timeout rejects with `TIMEOUT` — the hard
   * guarantee the design leans on, since cancellation can be ignored.
   */
  request(
    method: string,
    payload?: unknown,
    options?: { extensionId?: string; timeoutMs?: number },
  ): Promise<unknown> {
    if (this.disposed) {
      return Promise.reject(
        new RpcError('HOST_UNAVAILABLE', `El host no está disponible para "${method}".`),
      );
    }
    if (this.pending.size >= RPC_PENDING_LIMIT) {
      return Promise.reject(new RpcError('HOST_UNAVAILABLE', 'Demasiadas solicitudes en espera.'));
    }
    const id = this.nextId++;
    const extensionId = options?.extensionId ?? null;
    const timeoutMs = options?.timeoutMs && options.timeoutMs > 0
      ? options.timeoutMs
      : resolveTimeoutMs(method, this.options.timeouts);

    return new Promise<unknown>((resolve, reject) => {
      const timer = this.timers.setTimer(() => {
        this.pending.delete(id);
        this.emit({ type: 'request-timeout', method, extensionId });
        reject(new RpcError('TIMEOUT', `"${method}" no respondió en ${timeoutMs} ms.`));
      }, timeoutMs);
      this.pending.set(id, { method, extensionId, timer, resolve, reject });

      try {
        this.options.transport.send(this.envelope('request', id, method, payload, extensionId));
      } catch (err) {
        this.settleFailure(
          id,
          new RpcError('HOST_UNAVAILABLE', `No se pudo enviar "${method}": ${describe(err)}`),
        );
      }
    });
  }

  /** Fire-and-forget notification (`id: 0`). */
  notify(method: string, payload?: unknown, extensionId?: string): void {
    if (this.disposed) return;
    try {
      this.options.transport.send(
        this.envelope('event', 0, method, payload, extensionId ?? null),
      );
    } catch (err) {
      this.warn(`no se pudo notificar "${method}": ${describe(err)}`);
    }
  }

  /**
   * Stops waiting for a request and tells the peer. The peer may ignore it;
   * the request is settled locally regardless.
   */
  cancel(id: number, reason = 'Cancelado por Forge.'): void {
    const request = this.pending.get(id);
    if (!request) return;
    try {
      this.options.transport.send(
        this.envelope(
          'error',
          id,
          request.method,
          new RpcError('CANCELLED', reason).toPayload(),
          request.extensionId,
        ),
      );
    } catch (err) {
      this.warn(`no se pudo cancelar "${request.method}": ${describe(err)}`);
    }
    this.settleFailure(id, new RpcError('CANCELLED', reason));
  }

  /**
   * Rejects everything in flight and releases the transport. Called on every
   * generation change so a dead host never leaves a promise hanging.
   */
  dispose(error?: RpcError): void {
    if (this.disposed) return;
    this.disposed = true;
    const failure = error ?? new RpcError('HOST_UNAVAILABLE', 'El Extension Host se detuvo.');
    for (const id of [...this.pending.keys()]) this.settleFailure(id, failure);
    this.logs.flush();
    this.unsubscribe();
    try {
      this.options.transport.close();
    } catch (err) {
      this.warn(`cierre del transporte fallido: ${describe(err)}`);
    }
  }

  // ── Incoming traffic ──────────────────────────────────────────────────

  private handleMessage(message: unknown): void {
    if (this.disposed) return;
    if (!isRpcEnvelope(message)) {
      this.rejectMalformed(message);
      return;
    }
    // A late `activate` from a killed host must never reach the new one.
    if (message.gen !== this.options.generation) {
      this.emit({ type: 'dropped', reason: 'stale-generation', method: message.method });
      return;
    }
    switch (message.kind) {
      case 'response':
        this.settleResponse(message);
        return;
      case 'error':
        this.settleError(message);
        return;
      case 'request':
        void this.serveRequest(message);
        return;
      case 'event':
        this.receiveEvent(message);
        return;
      default:
        this.emit({ type: 'dropped', reason: 'malformed', method: message.method });
    }
  }

  private rejectMalformed(message: unknown): void {
    const method = readString(message, 'method')?.slice(0, 256).replace(/[\u0000-\u0020\u007f]/g, '_') || '<unknown>';
    this.emit({ type: 'dropped', reason: 'malformed', method });
    this.warn(`envelope inválido descartado (method="${method}")`);

    // Best effort: an unparseable request still deserves an answer when its
    // correlation id survived, so the caller fails fast instead of timing out.
    const id = readNumber(message, 'id');
    if (readString(message, 'kind') === 'request' && id !== null && id > 0) {
      this.sendError(id, method, null, new RpcError('INVALID_PAYLOAD', 'Envelope inválido.'));
    }
  }

  private settleResponse(envelope: RpcEnvelope): void {
    const request = this.pending.get(envelope.id);
    if (!request || !matchesResponse(envelope, request)) {
      this.emit({ type: 'dropped', reason: 'unknown-response', method: envelope.method });
      return;
    }
    this.pending.delete(envelope.id);
    this.timers.clearTimer(request.timer);
    request.resolve(envelope.payload);
  }

  private settleError(envelope: RpcEnvelope): void {
    const error = RpcError.fromPayload(envelope.payload);
    if (envelope.id === 0) {
      this.emit({ type: 'notification', envelope });
      return;
    }
    const request = this.pending.get(envelope.id);
    if (!request || !matchesResponse(envelope, request)) {
      this.emit({ type: 'dropped', reason: 'unknown-response', method: envelope.method });
      return;
    }
    this.settleFailure(envelope.id, error);
  }

  /** An unrelated command, a heartbeat or a stream of log lines must
   * never buy more time. Bound sequential prompts to ten minutes total. */
  private extendForInteraction(envelope: RpcEnvelope) {
    const id = envelope.parentId;
    if (!id || !envelope.extensionId) return;
    if (!interactiveRequest(envelope.method, envelope.payload)) return;
    const review = envelope.method === 'workspace.applyEdit';
    const entry = this.pending.get(id);
    if (!entry || entry.extensionId !== envelope.extensionId ||
      (review ? entry.method !== 'languages.invoke' :
        !['commands.execute', 'lifecycle.activate', 'languages.invoke', 'features.event', 'window.treeEvent', 'window.uiEvent'].includes(entry.method))) return;
    const now = this.timers.now();
    entry.interactionLimit ??= now + 600_000;
    const delay = Math.min(UI_TIMEOUT + 10_000, entry.interactionLimit - now);
    if (delay <= 0) return;
    this.timers.clearTimer(entry.timer);
    entry.timer = this.timers.setTimer(() => {
      this.emit({ type: 'request-timeout', method: entry.method, extensionId: entry.extensionId });
      this.settleFailure(id, new RpcError('TIMEOUT', 'Finalizó el tiempo de interacción.'));
    }, delay);
  }

  private async serveRequest(envelope: RpcEnvelope): Promise<void> {
    const handler = this.options.onRequest;
    if (!handler) {
      this.sendError(
        envelope.id,
        envelope.method,
        envelope.extensionId ?? null,
        new RpcError('UNSUPPORTED_API', `"${envelope.method}" no está soportado todavía.`),
      );
      return;
    }
    if (this.serving >= RPC_PENDING_LIMIT) {
      this.sendError(envelope.id, envelope.method, envelope.extensionId ?? null,
        new RpcError('HOST_UNAVAILABLE', 'Demasiadas solicitudes simultáneas.'));
      return;
    }
    this.serving++;
    try {
      this.extendForInteraction(envelope);
      const result = await handler(envelope);
      if (this.disposed) return;
      this.options.transport.send(
        this.envelope(
          'response',
          envelope.id,
          envelope.method,
          result === undefined ? null : result,
          envelope.extensionId ?? null,
        ),
      );
    } catch (err) {
      if (this.disposed) return;
      this.sendError(envelope.id, envelope.method, envelope.extensionId ?? null, toRpcError(err));
    } finally { this.serving--; }
  }

  private receiveEvent(envelope: RpcEnvelope): void {
    if (envelope.method === 'diagnostics.log') {
      this.logs.buffer(envelope);
      return;
    }
    this.emit({ type: 'notification', envelope });
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  private settleFailure(id: number, error: RpcError): void {
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    this.timers.clearTimer(request.timer);
    request.reject(error);
  }

  private sendError(
    id: number,
    method: string,
    extensionId: string | null,
    error: RpcError,
  ): void {
    try {
      this.options.transport.send(
        this.envelope('error', id, method, error.toPayload(), extensionId),
      );
    } catch (err) {
      this.warn(`no se pudo responder a "${method}": ${describe(err)}`);
    }
  }

  private envelope(
    kind: RpcEnvelope['kind'],
    id: number,
    method: string,
    payload: unknown,
    extensionId: string | null,
  ): RpcEnvelope {
    const envelope: RpcEnvelope = {
      v: RPC_PROTOCOL_VERSION,
      gen: this.options.generation,
      id,
      kind,
      method,
      payload: payload === undefined ? null : payload,
    };
    if (extensionId) envelope.extensionId = extensionId;
    return envelope;
  }

  private emit(event: RpcBrokerEvent): void {
    try {
      this.options.onEvent?.(event);
    } catch (err) {
      // A faulty subscriber must not break the message pump.
      this.warn(`suscriptor del broker falló: ${describe(err)}`);
    }
  }
}

function readString(value: unknown, key: string): string | null {
  if (value === null || typeof value !== 'object') return null;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === 'string' ? found : null;
}

function readNumber(value: unknown, key: string): number | null {
  if (value === null || typeof value !== 'object') return null;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === 'number' && Number.isSafeInteger(found) ? found : null;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Anything thrown by a handler becomes a typed error before it crosses. */
export function toRpcError(err: unknown): RpcError {
  if (err instanceof RpcError) return err;
  return new RpcError('INVALID_PAYLOAD', describe(err));
}
