import { connectAdapter, type Transport } from './transport';
import type { Descriptor, Message, Tracker } from '../vscode-api/debug-types';
import { object } from './framing';

type Listener = {
  event(name: string, body: Message): void;
  output(text: string): void;
  end(error?: Error): void;
  child(body: Message): Promise<boolean>;
};
type Pending = {
  command: string; resolve(body: Message): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout>;
};

export class DapConnection {
  private wire?: Transport;
  private sequence = 1;
  private closed = false;
  private pending = new Map<number, Pending>();
  constructor(private listener: Listener, private trackers: Tracker[] = []) {}

  private track(fn: (tracker: Tracker) => void) {
    for (const tracker of this.trackers) {
      try { fn(tracker); } catch { /* Observers do not control delivery. */ }
    }
  }

  connect(descriptor: Descriptor, workspace: string) {
    if (this.wire || this.closed) throw new Error('La conexión DAP ya fue utilizada.');
    this.track(tracker => tracker.onWillStartSession?.());
    try {
      const transport = connectAdapter(descriptor, workspace, {
        message: message => this.receive(object(message)),
        output: text => { if (!this.closed) this.listener.output(text); },
        error: error => this.dispose(error),
        exit: (code, signal) => this.dispose(undefined, code, signal),
      });
      if (this.closed) transport.dispose();
      else this.wire = transport;
    } catch (error) {
      this.dispose(error instanceof Error ? error : new Error('No se pudo conectar el adaptador.'));
      throw error;
    }
  }

  private receive(message: Message) {
    if (this.closed) return;
    this.track(tracker => tracker.onDidSendMessage?.(message));
    if (message.type === 'response') {
      const seq = message.request_seq;
      if (typeof seq !== 'number') return;
      const pending = this.pending.get(seq);
      if (!pending || pending.command !== message.command) return;
      clearTimeout(pending.timer);
      this.pending.delete(seq);
      if (message.success === true) pending.resolve(object(message.body));
      else pending.reject(new Error(typeof message.message === 'string' ? message.message : 'El adaptador rechazó ' + pending.command));
    } else if (message.type === 'event' && typeof message.event === 'string') {
      this.listener.event(message.event, object(message.body));
    } else if (message.type === 'request' && typeof message.command === 'string') {
      // A reverse request must never silently launch a terminal. A child
      // session goes through the same checks as one started by the extension.
      if (message.command !== 'startDebugging') this.answer(message, false, 'Petición inversa no admitida.');
      else void this.listener.child(object(message.arguments)).catch(() => false)
        .then(started => this.answer(message, started, 'No se pudo iniciar la sesión hija.'));
    }
  }
  private answer(request: Message, success: boolean, message: string) {
    if (this.closed) return;
    try {
      this.send({ seq: this.sequence++, type: 'response', command: request.command, request_seq: request.seq,
        success, ...(!success && { message }) });
    } catch { this.dispose(new Error('Se perdió la conexión con el adaptador.')); }
  }
  private send(message: Message) {
    if (!this.wire || this.closed) throw new Error('La sesión de depuración ha finalizado.');
    this.track(tracker => tracker.onWillReceiveMessage?.(message));
    this.wire.send(message);
  }

  request(command: string, args: unknown = {}, timeout = 12000) {
    return new Promise<Message>((resolve, reject) => {
      if (!command || command.length > 256 || this.pending.size >= 128) throw new Error('Solicitud DAP inválida.');
      const seq = this.sequence++;
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error('El adaptador no respondió a ' + command + '.'));
      }, timeout);
      this.pending.set(seq, { command, resolve, reject, timer });
      try { this.send({ type: 'request', seq, command, arguments: args }); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(seq);
        reject(error);
      }
    });
  }

  dispose(error?: Error, code?: number, signal?: string) {
    if (this.closed) return;
    this.closed = true;
    if (error) this.track(tracker => tracker.onError?.(error));
    this.track(tracker => tracker.onWillStopSession?.());
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error ?? new Error('La sesión de depuración ha finalizado.'));
    }
    this.pending.clear();
    try { this.wire?.dispose(); } catch { /* An exited adapter may already have closed its streams. */ }
    this.wire = undefined;
    this.track(tracker => tracker.onExit?.(code, signal));
    this.listener.end(error);
  }
}
