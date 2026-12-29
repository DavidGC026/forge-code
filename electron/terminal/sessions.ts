import type { TerminalProcess } from './process';

export type TerminalClient = {
  id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
};
export type ExitCause = 'process' | 'shutdown' | 'user' | 'extension';
export type TerminalObserver = {
  data?(value: string): void;
  input?(): void;
  active?(visible: boolean): void;
  exit?(code: number | undefined, cause: ExitCause): void;
};
type Session = {
  id: string; client: TerminalClient; process: TerminalProcess; observer: TerminalObserver;
  attached: boolean; buffer: string; code?: number; timer?: ReturnType<typeof setTimeout>;
};

export function dimensions(cols: number, rows: number) {
  return Number.isInteger(cols) && cols >= 1 && cols <= 1000 && Number.isInteger(rows) && rows >= 1 && rows <= 500;
}

const MAX_INITIAL = 1024 * 1024;

/** Data and control always use the creating renderer, even while another
 * window has focus. A fast process can finish before the renderer subscribes. */
export class TerminalSessions {
  private next = 1;
  private sessions = new Map<string, Session>();
  private active = new Map<number, Session>();
  get size() { return this.sessions.size; }

  add(client: TerminalClient, process: TerminalProcess, observer: TerminalObserver = {}) {
    const id = 'term-' + this.next++;
    const session: Session = { id, client, process, observer, attached: false, buffer: '' };
    this.sessions.set(id, session);
    session.timer = setTimeout(() => this.close(id, 'shutdown'), 15_000);
    session.timer.unref?.();
    process.onData(text => this.output(id, text));
    process.onExit(({ exitCode }) => this.finish(session, exitCode, 'process'));
    return id;
  }

  output(id: string, text: string) {
    const session = this.sessions.get(id);
    if (!session || session.code !== undefined || !text) return;
    session.observer.data?.(text);
    if (!session.attached) session.buffer = (session.buffer + text).slice(-MAX_INITIAL);
    else this.send(session, 'data', text);
  }

  private send(session: Session, event: string, data: unknown) {
    try {
      if (!session.client.isDestroyed()) session.client.send('terminal:' + event + ':' + session.id, data);
    } catch { /* A window may disappear concurrently with the final write. */ }
  }

  ready(client: TerminalClient, id: string) {
    const session = this.sessions.get(id);
    if (!session || session.attached || session.client !== client) return;
    clearTimeout(session.timer);
    session.attached = true;
    if (session.buffer) this.send(session, 'data', session.buffer);
    session.buffer = '';
    if (session.code !== undefined) {
      this.send(session, 'exit', session.code);
      this.forget(session);
    }
  }

  activate(client: TerminalClient, id?: string) {
    const current = this.active.get(client.id);
    if (current?.id === id) return;
    const next = id ? this.sessions.get(id) : undefined;
    if (next && (next.client !== client || next.code !== undefined)) return;
    this.active.delete(client.id);
    current?.observer.active?.(false);
    if (next) {
      this.active.set(client.id, next);
      next.observer.active?.(true);
    }
  }

  write(client: TerminalClient, id: string, text: string, fromUser = true) {
    const session = this.sessions.get(id);
    if (!session || session.client !== client || session.code !== undefined ||
        typeof text !== 'string' || text.length > 2 * 1024 * 1024) return false;
    try {
      if (fromUser) session.observer.input?.();
      session.process.write(text);
      return true;
    } catch { return false; }
  }

  resize(client: TerminalClient, id: string, cols: number, rows: number) {
    const session = this.sessions.get(id);
    if (!session || session.client !== client || session.code !== undefined || !dimensions(cols, rows)) return;
    try { session.process.resize(cols, rows); } catch { /* Already exiting. */ }
  }

  private forget(session: Session) {
    clearTimeout(session.timer);
    this.sessions.delete(session.id);
    if (this.active.get(session.client.id) === session) this.activate(session.client);
  }

  private finish(session: Session, code: number | undefined, cause: ExitCause) {
    if (session.code !== undefined || !this.sessions.has(session.id)) return;
    session.code = Number.isInteger(code) ? code! : 0;
    if (session.attached) this.send(session, 'exit', session.code);
    if (session.attached || cause !== 'process') this.forget(session);
    session.observer.exit?.(code, cause);
  }

  close(id: string, cause: Exclude<ExitCause, 'process'>, client?: TerminalClient) {
    const session = this.sessions.get(id);
    if (!session || (client && session.client !== client)) return;
    if (session.code !== undefined) { this.forget(session); return; }
    this.finish(session, undefined, cause);
    try { session.process.kill(); } catch { /* Already gone. */ }
  }

  closeAll(client?: TerminalClient) {
    for (const id of this.sessions.keys()) this.close(id, 'shutdown', client);
  }
}
