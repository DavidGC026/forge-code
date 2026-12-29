import { cleanIpcError } from '../store/utils/ipcError';
import type { ChatRole, ProviderId } from '../types';

let current: AbortController | undefined;

export function startRun() {
  current?.abort();
  current = new AbortController();
  return current.signal;
}

export function stopRun() {
  current?.abort();
  current = undefined;
}

export function finishRun(signal: AbortSignal) {
  if (current?.signal === signal) current = undefined;
}

export function makeId(prefix = 'm'): string {
  return prefix + '-' + crypto.randomUUID();
}

export function streamSingleTurn(args: {
  provider: ProviderId;
  model: string;
  chatMessages: ChatRole[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<{ raw: string; error?: string }> {
  const { signal, provider, model, chatMessages: messages } = args;
  return new Promise(resolve => {
    const api = window.electronAPI.ai;
    const streamId = makeId('s');
    let raw = '';
    let ended = false;
    const finish = (error?: string) => {
      if (ended) return;
      ended = true;
      signal.removeEventListener('abort', abort);
      listener.dispose();
      resolve({ raw, error });
    };
    const abort = () => {
      finish('Solicitud detenida.');
      void api.abortStream(streamId).catch(() => undefined);
    };
    const listener = api.onStream(streamId, (event, data) => {
      if (ended || signal.aborted) return;
      if (event === 'done') return finish();
      if (event === 'error') return finish(String(data));
      if (event === 'delta' && typeof data === 'string') {
        raw += data;
        if (raw.length > 4_000_000) {
          finish('La respuesta superó el tamaño permitido.');
          void api.abortStream(streamId).catch(() => undefined);
        } else args.onDelta(data);
      }
    });
    if (signal.aborted) return finish('Solicitud detenida.');
    signal.addEventListener('abort', abort, { once: true });
    api.chatStream({ streamId, provider, model, messages }).catch(error => finish(cleanIpcError(String(error?.message ?? error))));
  });
}
