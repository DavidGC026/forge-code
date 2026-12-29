import path from 'path';
import type { TaskMonitor } from './task-problems';
import {
  readLaunch, terminalName, terminalLimits, TerminalExitReason, type TerminalAction, type TerminalPresentation,
  type TerminalStarted, type TerminalEvent, type TerminalLaunch,
} from '../domain/terminals';
import type { TerminalClient, TerminalSessions, ExitCause } from '../../terminal/sessions';
import type { Launch, TerminalProcess } from '../../terminal/process';

type Entry = {
  owner: string; handle: number; client: TerminalClient; id: string; virtual: boolean;
  ended: boolean; interacted: boolean; end?: (code: number | undefined) => void;
};
type Options = {
  hub: TerminalSessions;
  trusted(): boolean;
  workspace(): string | null;
  client(): TerminalClient | undefined;
  authorise(owner: string, path: string): Promise<string>;
  monitor?(owner: string, run: number, cwd: string): TaskMonitor | null | undefined;
  start(launch: Launch): TerminalProcess;
  send(owner: string, event: TerminalEvent): Promise<unknown>;
};
type EventData = TerminalEvent extends infer E ? E extends TerminalEvent ? Omit<E, 'handle'> : never : never;
const cause = {
  process: TerminalExitReason.Process, user: TerminalExitReason.User,
  extension: TerminalExitReason.Extension, shutdown: TerminalExitReason.Shutdown,
};

export class ExtensionTerminals {
  private owners = new Set<string>();
  private sessions = new Map<string, Entry>();
  private clients = new Set<TerminalClient>();
  constructor(private options: Options) {}

  begin(owners: string[]) {
    this.owners = new Set(owners);
    const previous = this.sessions;
    this.sessions = new Map();
    for (const entry of previous.values()) {
      entry.ended = true;
      if (entry.id) this.options.hub.close(entry.id, 'shutdown');
    }
    // Finished processes leave a readable transcript until the user closes
    // the tab or the workspace/host changes.
    for (const client of this.clients) this.present({ kind: 'reset' }, client);
    this.clients.clear();
  }

  private present(message: TerminalPresentation, client: TerminalClient) {
    if (client.isDestroyed()) return false;
    try { client.send('terminal:session', message); return true; }
    catch { return false; }
  }

  private notify(entry: Entry, event: EventData) {
    if (!entry.ended) void this.options.send(entry.owner, { handle: entry.handle, ...event }).catch(() => undefined);
  }

  private virtual(entry: Entry): TerminalProcess {
    return {
      pid: 0,
      onData() {},
      onExit(callback) { entry.end = code => callback({ exitCode: code ?? 0 }); },
      write: text => this.notify(entry, { kind: 'input', text }),
      resize: (columns, rows) => this.notify(entry, { kind: 'dimensions', columns, rows }),
      kill() {},
    };
  }

  private finish(entry: Entry, code: number | undefined, reason: ExitCause) {
    if (entry.ended) return;
    this.notify(entry, { kind: 'exit', code, reason: cause[reason] });
    entry.ended = true;
    this.sessions.delete(entry.owner + ':' + entry.handle);
    if (reason === 'extension') this.present({ kind: 'remove', id: entry.id, owner: entry.owner }, entry.client);
  }

  private async create(owner: string, handle: number, raw: TerminalLaunch, taskRun?: number, signal?: AbortSignal): Promise<TerminalStarted | null> {
    const key = owner + ':' + handle;
    const root = this.options.workspace();
    const launch = readLaunch(raw);
    if (!root || !path.isAbsolute(root) || !launch || this.sessions.has(key) ||
        this.sessions.size >= terminalLimits.total ||
        Array.from(this.sessions.values()).filter(entry => entry.owner === owner).length >= terminalLimits.perOwner)
      return null;
    const client = this.options.client();
    if (!client || client.isDestroyed()) return null;
    const entry: Entry = { owner, handle, id: '', virtual: launch.virtual, client, ended: false, interacted: false };
    this.sessions.set(key, entry);
    try {
      const cwd = launch.cwd ?? root;
      if (/^[a-z][\w+.-]*:\/\//i.test(cwd)) return null;
      const real = await this.options.authorise(owner, path.resolve(root, cwd));
      if (signal?.aborted || entry.ended || !this.options.trusted() || this.options.workspace() !== root || client.isDestroyed()) return null;
      const monitor = taskRun === undefined ? undefined : this.options.monitor?.(owner, taskRun, real);
      if (monitor === null) return null;
      const child = entry.virtual ? this.virtual(entry) : this.options.start({
        executable: launch.shellPath, args: launch.shellArgs, env: launch.env, strictEnv: launch.strictEnv, cwd: real,
      });
      entry.id = this.options.hub.add(client, child, {
        active: active => this.notify(entry, { kind: 'active', active }),
        input: () => {
          if (entry.interacted) return;
          entry.interacted = true;
          this.notify(entry, { kind: 'interact' });
        },
        data: monitor?.data,
        exit: (code, reason) => {
          monitor?.end(reason === 'process');
          this.finish(entry, code, reason);
        },
      });
      if (launch.message) this.options.hub.output(entry.id, launch.message + '\r\n');
      this.clients.add(client);
      if (!this.present({ kind: 'add', owner, id: entry.id, name: launch.name, virtual: entry.virtual }, client)) {
        this.options.hub.close(entry.id, 'shutdown');
        return null;
      }
      if (launch.initialShow !== undefined)
        this.present({ kind: 'show', owner, id: entry.id, preserveFocus: launch.initialShow }, client);
      return { id: entry.id, pid: child.pid || undefined };
    } catch { return null; }
    finally { if (!entry.id && this.sessions.get(key) === entry) this.sessions.delete(key); }
  }

  async handle(owner: string, query: TerminalAction, signal?: AbortSignal) {
    if (!this.owners.has(owner) || !this.options.trusted() || !Number.isSafeInteger(query?.handle) || query.handle < 1)
      return false;
    if (query.action === 'create') return this.create(owner, query.handle, query.options, query.taskRun, signal);
    const entry = this.sessions.get(owner + ':' + query.handle);
    if (!entry?.id || entry.ended) return false;
    const { id, client } = entry;
    switch (query.action) {
      case 'show': return this.present({ id, owner, kind: 'show', preserveFocus: query.preserveFocus === true }, client);
      case 'hide': return this.present({ id, owner, kind: 'hide' }, client);
      case 'rename': {
        const name = terminalName(query.name);
        return !!name && entry.virtual && this.present({ id, owner, kind: 'rename', name }, client);
      }
      case 'send': case 'write': {
        if (typeof query.text !== 'string' || query.text.length > terminalLimits.text) return false;
        if (query.action === 'send') return this.options.hub.write(client, id, query.text, false);
        if (!entry.virtual) return false;
        this.options.hub.output(id, query.text);
        return true;
      }
      case 'end':
        if (!entry.virtual || (query.code !== undefined && !Number.isInteger(query.code))) return false;
        entry.end?.(query.code);
        return true;
      case 'dispose':
        this.options.hub.close(id, 'extension');
        return true;
      default: return false;
    }
  }
}
