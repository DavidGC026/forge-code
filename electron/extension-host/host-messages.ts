import { attributeRequest } from './rejections';
import { AsyncLocalStorage } from 'async_hooks';
import { interactiveRequest, matchesResponse, RPC_PENDING_LIMIT, RpcError, RPC_PROTOCOL_VERSION, type RpcEnvelope, type RpcLogLevel } from '../extensions/domain/rpc-protocol';
import { UI_TIMEOUT } from '../extensions/domain/workbench-ui';
import type { BootstrapResponderOptions } from './responder';

export function hostMessages(options: BootstrapResponderOptions, generation: () => number) {
  // The host's own outbound requests (`window.showMessage`, …). Ids are
  // per sender, so they may collide with main's; there is no ambiguity
  // because only *responses* are matched here and only *requests* are
  // switched on below.
  const pending = new Map<number, {
    method: string;
    extensionId?: string;
    generation: number;
    resolve: (value: unknown) => void;
    reject: (err: RpcError) => void;
    timer: ReturnType<typeof setTimeout> | null;
  }>();
  let nextRequestId = 1;

  const reply = (
    request: RpcEnvelope,
    kind: 'response' | 'error',
    payload: unknown,
  ): RpcEnvelope => ({
    v: RPC_PROTOCOL_VERSION,
    // The generation is echoed, never invented: main is its only source and
    // discards anything that comes back with a stale one.
    gen: request.gen,
    id: request.id,
    kind,
    method: request.method,
    payload,
    ...(request.extensionId ? { extensionId: request.extensionId } : {}),
  });

  const fail = (request: RpcEnvelope, error: RpcError): RpcEnvelope =>
    reply(request, 'error', error.toPayload());

  const notify = (method: string, payload: unknown, extensionId?: string): void => {
    options.notify?.({
      v: RPC_PROTOCOL_VERSION,
      gen: generation(),
      id: 0,
      kind: 'event',
      method,
      payload,
      ...(extensionId ? { extensionId } : {}),
    });
  };

  /**
   * Asks main something and waits. Rejects on timeout rather than hanging:
   * an extension awaiting a message box that main never answers would
   * otherwise keep its activation promise alive for the whole session.
   */
  // Attribute nested interactions to the right command even when two run concurrently.
  const parent = new AsyncLocalStorage<number>();
  const hostRequest = (
    method: string,
    payload: unknown,
    extensionId?: string,
    timeoutMs = method === 'window.ui' || interactiveRequest(method, payload) ? UI_TIMEOUT + 5_000 : 60_000,
  ): Promise<unknown> => new Promise((resolve, failRequest) => {
    const reject = (error: RpcError) => failRequest(attributeRequest(error, extensionId));
    if (!options.notify) {
      reject(new RpcError('HOST_UNAVAILABLE', 'El host no tiene canal hacia main.'));
      return;
    }
    if (pending.size >= RPC_PENDING_LIMIT) {
      reject(new RpcError('HOST_UNAVAILABLE', 'Demasiadas solicitudes en espera.'));
      return;
    }
    const id = nextRequestId++;
    const timer = timeoutMs > 0
      ? setTimeout(() => {
        pending.delete(id);
        reject(new RpcError('TIMEOUT', `"${method}" no obtuvo respuesta de Forge.`));
      }, timeoutMs)
      : null;
    // `unref` where available: a pending message box must not keep the
    // process alive when everything else is done.
    timer?.unref?.();
    pending.set(id, { method, extensionId, generation: generation(), resolve, reject, timer });

    try {
      options.notify({
        v: RPC_PROTOCOL_VERSION,
        gen: generation(),
        id,
        kind: 'request',
        ...(interactiveRequest(method, payload) && parent.getStore()
          ? { parentId: parent.getStore() } : {}),
        method,
        payload,
        ...(extensionId ? { extensionId } : {}),
      });
    } catch {
      pending.delete(id);
      if (timer) clearTimeout(timer);
      reject(new RpcError('HOST_UNAVAILABLE', 'Se interrumpió el canal hacia Forge.'));
    }
  });

  const settle = (message: RpcEnvelope): void => {
    const entry = pending.get(message.id);
    if (!entry || message.gen !== entry.generation || !matchesResponse(message, entry)) return;
    pending.delete(message.id);
    if (entry.timer) clearTimeout(entry.timer);
    if (message.kind === 'error') entry.reject(RpcError.fromPayload(message.payload));
    else entry.resolve(message.payload);
  };

  const log = (level: RpcLogLevel, message: string, extensionId?: string): void => {
    notify('diagnostics.log', { level, message, extensionId: extensionId ?? null }, extensionId);
  };

  /** Requests carrying `{ id }`; anything else is refused at the edge. */
  const extensionIdOf = (request: RpcEnvelope): string => {
    const payload = request.payload as { id?: unknown } | null;
    const id = payload && typeof payload === 'object' ? payload.id : undefined;
    if (typeof id !== 'string' || !id) {
      throw new RpcError('INVALID_PAYLOAD', `"${request.method}" requiere { id: string }.`);
    }
    return id;
  };

  return { reply, fail, notify, log, extensionIdOf, parent, hostRequest, settle };
}
