import path from 'node:path';
import { matchesEditor, type EditorChoice, type OpenWith } from '../domain/custom-editors';
import { inside } from './execution-target';
import { randomBytes } from 'node:crypto';
import { viewType, type WebResolution } from '../domain/webviews';
import type { Recovery, WebviewHistory } from './webview-history';
import type { WebOwner } from './webview-service';

type Ticket = { displayName?: string; prepared?: boolean; slot?: string; owner: string; request: WebResolution; client: number };
type Ports = {
  activate?(owner: string, reason: string): Promise<void>;
  deliver(owner: string, request: WebResolution): Promise<unknown>;
  live(): boolean;
  history: WebviewHistory;
  workspace(): string | null;
  restored(slot: string): boolean;
  customExists(client: number, owner: string, query: OpenWith): boolean;
  check(owner: string, file: string, text: boolean): Promise<boolean>;
  show(client: number, file: string): Promise<boolean>;
  exists(client: number, owner: string, type: string): boolean;
  discard(token: string): void;
};

/** Only an activation initiated by the client that requested a declared
 * view may place a panel in that window. Switching focus cannot retarget it. */
export class WebviewResolver {
  private records = new Map<string, WebOwner>();
  private pending = new Map<string, Promise<boolean>>();
  private reviving = new Map<number, symbol>();
  private tickets = new Map<string, Ticket>();
  constructor(private ports: Ports) {}

  begin(owners: WebOwner[]) {
    this.records = new Map(owners.map(record => [record.id, record]));
    this.pending.clear();
    this.tickets.clear();
    this.reviving.clear();
  }

  disconnect(client: number) {
    this.reviving.delete(client);
    for (const [key, ticket] of this.tickets) if (ticket.client === client) this.tickets.delete(key);
  }

  ticket(token: string) {
    return this.tickets.get(token);
  }

  async restore(client: number) {
    const workspace = this.ports.workspace();
    if (!workspace || !this.ports.live() || this.reviving.has(client)) return;
    const generation = Symbol();
    const valid = () => this.reviving.get(client) === generation && this.ports.live() && this.ports.workspace() === workspace;
    this.reviving.set(client, generation);
    try {
      for (const owner of this.records.values()) {
        if (!valid()) return;
        for (const entry of this.ports.history.panels(workspace, owner)) {
          if (!valid()) return;
          if (this.ports.restored(entry.id)) continue;
          if (entry.role === 'custom' && entry.file) {
            await this.custom(client, owner.id, { type: entry.type, file: entry.file, preserve: true }, entry);
            continue;
          }
          const request: WebResolution = {
            token: randomBytes(16).toString('hex'), kind: 'resolve', type: entry.type,
            title: entry.title, role: 'panel', state: entry.state,
          };
          await this.open({ owner: owner.id, request, client, slot: entry.id }, 'onWebviewPanel:' + entry.type);
        }
      }
    } finally {
      if (this.reviving.get(client) === generation) this.reviving.delete(client);
    }
  }

  choices(file: string) {
    const root = this.ports.workspace();
    const choices: EditorChoice[] = [];
    if (!root || !this.ports.live() || typeof file !== 'string' || file.length > 4096 ||
        file.includes('\0') || !path.isAbsolute(file) || !inside(root, file)) return choices;
    const relative = path.relative(root, file).split(path.sep).join('/');
    for (const owner of this.records.values()) {
      for (const entry of owner.customEditors ?? []) {
        if (!matchesEditor(entry, relative)) continue;
        const { viewType, displayName, priority } = entry;
        choices.push({ viewType, displayName, priority, owner: owner.id });
        if (choices.length >= 64) return choices;
      }
    }
    return choices;
  }

  custom(client: number, owner: string, query: OpenWith, saved?: Recovery) {
    const choice = this.choices(query?.file).find(item => item.owner === owner && item.viewType === query.type);
    if (!choice || !client) return Promise.resolve(false);
    if (this.ports.customExists(client, owner, query)) return Promise.resolve(true);
    const key = JSON.stringify([client, owner, query.type, query.file]);
    const current = this.pending.get(key);
    if (current) return current;
    const request: WebResolution = {
      kind: 'resolve', role: 'custom', token: randomBytes(16).toString('hex'), type: query.type,
      file: query.file, title: path.basename(query.file), state: saved?.state, preserve: query.preserve === true,
    };
    const job = this.open({ owner, request, client, slot: saved?.id, displayName: choice.displayName },
      'onCustomEditor:' + query.type).finally(() => {
      if (this.pending.get(key) === job) this.pending.delete(key);
    });
    this.pending.set(key, job);
    return job;
  }

  async prepare(owner: string, token: string) {
    const ticket = this.tickets.get(token);
    const file = ticket?.request.file;
    const live = () => this.tickets.get(token) === ticket && this.ports.live();
    if (!ticket || !file || ticket.prepared || ticket.owner !== owner || ticket.request.role !== 'custom' || !live()) return false;
    if (!await this.ports.check(owner, file, true) || !live() || !await this.ports.show(ticket.client, file) || !live()) return false;
    ticket.prepared = true;
    return true;
  }

  sidebar(client: number, owner: string, type: string) {
    const record = this.records.get(owner);
    const view = record?.views?.find(item => item.type === 'webview' && item.id === type);
    const workspace = this.ports.workspace();
    if (!workspace || !record || !view || !viewType(type) || !this.ports.live()) return Promise.resolve(false);
    if (this.ports.exists(client, owner, type)) return Promise.resolve(true);
    const key = JSON.stringify([client, owner, type]);
    const current = this.pending.get(key);
    if (current) return current;
    const saved = this.ports.history.sidebar(workspace, record, type);
    const request: WebResolution = {
      state: saved?.state, token: randomBytes(16).toString('hex'), kind: 'resolve', type, title: view.name, role: 'sidebar',
    };
    const job = this.open({ owner, request, client, slot: saved?.id }, 'onView:' + type).finally(() => {
      if (this.pending.get(key) === job) this.pending.delete(key);
    });
    this.pending.set(key, job);
    return job;
  }

  private async open(ticket: Ticket, reason: string) {
    const { request, owner } = ticket;
    const token = request.token;
    this.tickets.set(token, ticket);
    let accepted = false;
    const live = () => this.tickets.get(token) === ticket && this.ports.live();
    try {
      if (request.role === 'custom' && (!request.file || !await this.ports.check(owner, request.file, false) || !live())) return false;
      await this.ports.activate?.(owner, reason);
      if (!live()) return false;
      if (request.file && (!await this.ports.check(owner, request.file, false) || !live())) return false;
      accepted = await this.ports.deliver(owner, request) === true && live();
      return accepted;
    } catch { return false; }
    finally {
      this.tickets.delete(token);
      if (!accepted) this.ports.discard(token);
    }
  }
}
