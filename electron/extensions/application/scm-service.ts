import { readScm, scmIndex, SCM_LIMITS, type HostScmRequest, type ScmAction, type ScmRequest,
  type ScmResult, type ScmSnapshot, type ScmSource, type ScmUpdate } from '../domain/scm';
import type { ExtensionFileSystemPort } from './extension-file-system';

type Ports = {
  changed(): void;
  trusted(): boolean;
  send(owner: string, request: HostScmRequest): Promise<unknown>;
  authorise(owner: string, path: string): Promise<string>;
  fs: Pick<ExtensionFileSystemPort, 'stat' | 'readFile'>;
};
type Entry = { source: ScmSource; provider: number; pending: number };
export type ScmContribution = { id: string; menus?: { menu: string; command: string }[] };

export class ScmService {
  private next = 1;
  private revision = 0;
  private entries = new Map<number, Entry>();
  private owners = new Map<string, ScmContribution>();
  constructor(private ports: Ports) {}

  begin(records: ScmContribution[]) {
    this.entries.clear();
    this.owners = new Map(records.map(record => [record.id, record]));
    this.changed();
  }

  release(owner: string) {
    this.owners.delete(owner);
    const size = this.entries.size;
    for (const [key, item] of this.entries) if (item.source.owner === owner) this.entries.delete(key);
    if (size !== this.entries.size) this.changed();
  }

  private changed() { this.revision++; this.ports.changed(); }
  snapshot(): ScmSnapshot {
    return { revision: this.revision, sources: Array.from(this.entries.values(), item => item.source),
      trusted: this.ports.trusted() };
  }

  update(owner: string, event: ScmUpdate) {
    if (!this.owners.has(owner) || !Number.isSafeInteger(event?.provider) || event.provider <= 0) return false;
    const mine = [...this.entries.values()].filter(item => item.source.owner === owner);
    const entry = mine.find(item => item.provider === event.provider);
    if (event.data === undefined) {
      if (!entry) return false;
      this.entries.delete(entry.source.key);
    } else {
      const data = readScm(event.data);
      if (!data || (entry && (data.revision <= entry.source.revision || data.id !== entry.source.id))) return false;
      if (entry) entry.source = { ...data, key: entry.source.key, owner };
      else {
        if (mine.length >= SCM_LIMITS.sources || this.entries.size >= 128) return false;
        const key = this.next++;
        this.entries.set(key, { source: { ...data, key, owner }, provider: event.provider, pending: 0 });
      }
    }
    this.changed();
    return true;
  }

  private action(source: ScmSource, query: ScmRequest): ScmAction | null {
    if (query.action === 'edit' || query.action === 'accept') {
      if (!source.input.visible || !source.input.enabled || (query.action === 'accept' && !source.accept) ||
          typeof query.value !== 'string' || query.value.length > SCM_LIMITS.input || source.input.stamp !== query.stamp)
        return null;
      return { action: query.action, value: query.value, stamp: query.stamp };
    }
    if (query.action === 'button') return scmIndex(query.index, source.buttons.length)
      ? { action: 'button', index: query.index } : null;
    const { group, file } = query;
    if (group !== undefined && !scmIndex(group, source.groups.length)) return null;
    if (file !== undefined && (group === undefined || !scmIndex(file, source.groups[group].files.length))) return null;
    if (query.action === 'menu') {
      const menu = file !== undefined ? 'scm/resourceState/context' : group !== undefined ? 'scm/resourceGroup/context' : 'scm/title';
      return this.owners.get(source.owner)?.menus?.some(item => item.menu === menu && item.command === query.command)
        ? { action: 'menu', command: query.command, group, file } : null;
    }
    if (group === undefined || file === undefined || (query.action !== 'open' &&
        (query.action !== 'compare' || !source.diff))) return null;
    return { action: query.action, group, file };
  }

  private async checked(owner: string, path: unknown): Promise<string> {
    if (!path || typeof path !== 'string' || path.length > 8192 || path.includes('\0')) throw new Error('Ruta inválida.');
    const real = await this.ports.authorise(owner, path);
    const info = await this.ports.fs.stat(real);
    if (!(info.type & 1) || info.size > SCM_LIMITS.bytes) throw new Error('Archivo inválido o demasiado grande.');
    return real;
  }

  private async read(path: string) {
    const bytes = await this.ports.fs.readFile(path);
    if (bytes.length > SCM_LIMITS.bytes || bytes.includes(0)) throw new Error('El archivo no es de texto.');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  async request(query: ScmRequest): Promise<ScmResult> {
    const entry = this.entries.get(query?.key);
    if (!entry || !this.ports.trusted() || entry.pending >= 32) return null;
    const { source, provider } = entry;
    if (query.action !== 'edit' && source.revision !== query.revision) return null;
    const action = this.action(source, query);
    if (!action) return null;
    const live = () => this.entries.get(source.key) === entry && this.ports.trusted();
    entry.pending++;
    try {
      if (action.action === 'edit') source.input.value = action.value;
      const answer = await this.ports.send(source.owner, { ...action, provider, revision: source.revision });
      if (!live()) return null;
      if (answer === true) return { ok: true };
      if (source !== entry.source || !answer || typeof answer !== 'object' ||
          (action.action !== 'open' && action.action !== 'compare')) return null;
      const reply = answer as { path?: string; original?: string };
      const path = await this.checked(source.owner, reply.path);
      if (action.action === 'open') return live() && entry.source === source ? { ok: true, path } : null;
      const left = await this.checked(source.owner, reply.original);
      if (!live() || entry.source !== source) return null;
      const [original, modified] = await Promise.all([this.read(left), this.read(path)]);
      return live() && entry.source === source ? { ok: true, path, original, modified } : null;
    } catch { return null; }
    finally { entry.pending--; }
  }
}
