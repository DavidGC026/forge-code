import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { ContentLengthReader, frameMessage } from '../protocol/content-length';
import { isLspObject } from '../contracts/lsp';

const BYTES = 32 * 1024 * 1024;
const MAX_REQUESTS = 256;
type Packet = Record<string, unknown>;
type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type Notify = (method: string, params: unknown) => void;

/** A connection owns the buffers, requests and callbacks of exactly one
 * child. Even a late exit after a forced shutdown only cleans its own map. */
export class LspConnection {
  private sequence = 0;
  private pending = new Map<number, Pending>();
  private ended = false;
  private closing?: Promise<void>;
  private initialized = false;
  private onFinish!: () => void;
  private finished = new Promise<void>(resolve => { this.onFinish = resolve; });

  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly notify: Notify,
    private readonly timeoutMs = 20_000,
  ) {
    const reader = new ContentLengthReader(packet => this.dispatch(packet), BYTES, 'LSP');
    child.once('exit', () => this.finish());
    child.on('error', () => this.terminate());
    child.stdin.on('error', () => this.terminate());
    child.stdout.on('error', () => this.terminate());
    child.stderr.on('error', () => this.terminate());
    child.stderr.on('data', (data: Buffer) => {
      const line = data.toString('utf8', 0, 4096).trim();
      if (line && !this.ended) console.debug('[forge:lsp:stderr]', line);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      if (this.ended) return;
      try {
        reader.push(chunk);
      } catch {
        console.warn('[forge:lsp] Respuesta del servidor inválida.');
        this.terminate();
      }
    });
  }

  get running() {
    return !this.ended && !this.closing && this.initialized;
  }

  async initialize(params: unknown) {
    const response = await this.request('initialize', params);
    if (this.ended || this.closing || !isLspObject(response) || !isLspObject(response.capabilities))
      throw new Error('Inicialización LSP incompleta.');
    this.send({ method: 'initialized', params: {} });
    this.initialized = true;
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.ended || (this.closing && method !== 'shutdown')) return Promise.reject(new Error('El LSP se ha detenido.'));
    if (this.pending.size >= MAX_REQUESTS) return Promise.reject(new Error('Demasiadas consultas LSP pendientes.'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error('Tiempo agotado en ' + method));
        if (this.running) this.notification('$/cancelRequest', { id });
      }, method === 'shutdown' ? 800 : this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ id, method, params });
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  notification(method: string, params: unknown) {
    if (!this.running) return;
    try {
      this.send({ method, params });
    } catch {
      // A dropped document change would leave subsequent replies out of sync.
      this.terminate();
    }
  }

  private send(packet: Packet) {
    if (this.ended || !this.child.stdin.writable) throw new Error('El canal LSP está cerrado.');
    const bytes = frameMessage({ jsonrpc: '2.0', ...packet }, BYTES, 'LSP');
    if (this.child.stdin.writableLength + bytes.length > 2 * BYTES) throw new Error('Cola LSP llena.');
    this.child.stdin.write(bytes);
  }

  private dispatch(packet: Packet) {
    if (this.ended || packet.jsonrpc !== '2.0') return;
    const { id, method, params, error } = packet;
    if (method === undefined && typeof id === 'number') {
      const reply = this.pending.get(id);
      if (!reply) return;
      clearTimeout(reply.timer);
      this.pending.delete(id);
      if (isLspObject(error)) reply.reject(new Error(typeof error.message === 'string' ? error.message : 'Error LSP'));
      else reply.resolve(packet.result);
      return;
    }
    if (typeof method !== 'string' || this.closing) return;
    if (typeof id === 'number' || typeof id === 'string') {
      if (method === 'workspace/configuration' && isLspObject(params) && Array.isArray(params.items)
        && params.items.length <= 4096) this.send({ id, result: params.items.map(() => ({})) });
      else if (method === 'window/workDoneProgress/create') this.send({ id, result: null });
      else this.send({ id, error: { code: -32601, message: 'Método no disponible' } });
    } else if (id === undefined && this.running) {
      this.notify(method, params);
    }
  }

  close(): Promise<void> {
    return this.closing ??= this.shutdown();
  }

  private async shutdown() {
    if (this.ended) return;
    this.rejectRequests();
    if (!this.initialized) return this.terminate();
    try {
      // Process the shutdown reply even while all notifications are muted.
      await this.request('shutdown', null);
      if (this.ended) return;
      this.send({ method: 'exit', params: null });
      this.child.stdin.end();
    } catch {
      return this.terminate();
    }
    const timer = setTimeout(() => this.terminate(), 500);
    await this.finished;
    clearTimeout(timer);
  }

  private rejectRequests() {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('El servidor de lenguaje se ha detenido.'));
    }
    this.pending.clear();
  }

  private terminate() {
    if (this.ended) return;
    this.finish();
    try { this.child.kill('SIGTERM'); } catch { /* the child already exited */ }
  }

  private finish() {
    if (this.ended) return;
    this.ended = true;
    this.rejectRequests();
    this.onFinish();
  }
}
