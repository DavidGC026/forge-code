import type { WebContents } from 'electron';
import { PROVIDERS, streamChat, type StreamHandle } from '../ai-providers';
import type { AiStreamEvent, ChatRole, ProviderId } from '../contracts/workbench';

type Request = { streamId: string; provider: ProviderId; model: string; messages: ChatRole[] };
type Entry = { abort: () => void };
type Client = Pick<WebContents, 'send' | 'isDestroyed'>;

/** Stream handles are private to the initiating window. Reserve a slot before
 * calling the provider because it may invoke the error callback synchronously. */
export class ChatStreams {
  private active = new Map<string, Entry>();

  constructor(
    private readonly client: Client,
    private readonly apiKey: (provider: ProviderId) => string | undefined,
    private readonly run = streamChat,
    private readonly timeout = 120_000,
  ) {}

  start(request: Request) {
    const { streamId, provider, model, messages } = request ?? {};
    if (typeof streamId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(streamId) || this.active.has(streamId))
      throw new Error('Identificador de solicitud inválido.');
    if (this.active.size >= 8) throw new Error('Hay demasiadas solicitudes en curso.');
    if (!PROVIDERS.some(p => p.id === provider) || typeof model !== 'string' || !model || model.length > 512)
      throw new Error('Proveedor o modelo inválido.');
    if (!Array.isArray(messages) || !messages.length || messages.length > 4096 ||
      messages.some(m => !m || !['system', 'user', 'assistant'].includes(m.role) || typeof m.content !== 'string')
      || messages.reduce((sum, m) => sum + m.content.length, 0) > 16_000_000)
      throw new Error('El historial contiene mensajes inválidos o es demasiado grande.');
    const apiKey = this.apiKey(provider);
    if (!apiKey) throw new Error('Falta la clave del proveedor seleccionado.');
    let handle: StreamHandle | undefined;
    const entry = { abort: () => {
      if (this.active.get(streamId) !== entry) return;
      this.active.delete(streamId);
      clearTimeout(timer);
      try { handle?.abort(); } catch { /* the remote request may already be closed */ }
    }};
    const send = (payload: AiStreamEvent) => {
      if (this.client.isDestroyed()) return;
      this.client.send('ai:stream:' + streamId, payload);
    };
    const timer = setTimeout(() => {
      if (this.active.get(streamId) !== entry) return;
      entry.abort();
      send({ event: 'error', data: 'El proveedor dejó de responder.' });
    }, this.timeout);
    const deliver = (payload: AiStreamEvent) => {
      if (this.active.get(streamId) !== entry) return;
      if (payload.event === 'delta') timer.refresh();
      else {
        clearTimeout(timer);
        this.active.delete(streamId);
      }
      send(payload);
    };
    this.active.set(streamId, entry);
    try {
      handle = this.run({ apiKey, provider, model, messages, handlers: {
        onDelta: data => deliver({ event: 'delta', data }),
        onDone: () => deliver({ event: 'done', data: null }),
        onError: error => deliver({ event: 'error', data: error.message || 'Error del proveedor.' }),
      }});
      return true;
    } catch (error) {
      entry.abort();
      throw error;
    }
  }

  stop(id: string) {
    this.active.get(id)?.abort();
  }

  close() {
    for (const entry of this.active.values()) entry.abort();
  }
}
