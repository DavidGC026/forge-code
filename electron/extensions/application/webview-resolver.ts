import { randomBytes } from 'node:crypto';
import { viewType, type WebResolution } from '../domain/webviews';
import type { WebOwner } from './webview-service';

type Ticket = { owner: string; request: WebResolution; client: number };
type Ports = {
  activate?(owner: string, reason: string): Promise<void>;
  deliver(owner: string, request: WebResolution): Promise<unknown>;
  live(): boolean;
  exists(client: number, owner: string, type: string): boolean;
  discard(token: string): void;
};

/** Only an activation initiated by the client that requested a declared
 * view may place a panel in that window. Switching focus cannot retarget it. */
export class WebviewResolver {
  private records = new Map<string, WebOwner>();
  private pending = new Map<string, Promise<boolean>>();
  private tickets = new Map<string, Ticket>();
  constructor(private ports: Ports) {}

  begin(owners: WebOwner[]) {
    this.records = new Map(owners.map(record => [record.id, record]));
    this.pending.clear();
    this.tickets.clear();
  }

  disconnect(client: number) {
    for (const [key, ticket] of this.tickets) if (ticket.client === client) this.tickets.delete(key);
  }

  ticket(token: string) {
    return this.tickets.get(token);
  }

  sidebar(client: number, owner: string, type: string) {
    const record = this.records.get(owner);
    const view = record?.views?.find(item => item.type === 'webview' && item.id === type);
    if (!view || !viewType(type) || !this.ports.live()) return Promise.resolve(false);
    if (this.ports.exists(client, owner, type)) return Promise.resolve(true);
    const key = JSON.stringify([client, owner, type]);
    const current = this.pending.get(key);
    if (current) return current;
    const request: WebResolution = {
      token: randomBytes(16).toString('hex'), kind: 'resolve', type, title: view.name, role: 'sidebar',
    };
    const job = this.open({ owner, request, client }, 'onView:' + type).finally(() => {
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
      await this.ports.activate?.(owner, reason);
      if (!live()) return false;
      accepted = await this.ports.deliver(owner, request) === true && live();
      return accepted;
    } catch { return false; }
    finally {
      this.tickets.delete(token);
      if (!accepted) this.ports.discard(token);
    }
  }
}
