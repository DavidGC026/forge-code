import type { Outcome, PackageActivity } from '../domain/runtime-evidence';
import { extensionId, catalogVersion } from '../domain/catalog';
import { FORGE_VSCODE_API_VERSION } from '../domain/vscode-engine';
import type { HealthLog, HealthSnapshot, Incident, Observations } from '../domain/extension-health';
import type { ExtensionHostEvent } from './ports/extension-host';

type Owner = { id: string; version: string };
type Ports = {
  read(): unknown;
  write(incidents: Incident[]): void;
  changed(): void;
  now?(): number;
};

const incidentLimit = 32;
const positive = (value: number) => Number.isSafeInteger(value) && value >= 0;

function stored(value: unknown): Incident[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-incidentLimit).flatMap((item): Incident[] => {
    if (!item || !positive(item.generation) || !positive(item.at) || item.at > 8640000000000000) return [];
    const { generation, at, kind } = item;
    if (kind === 'isolated') {
      const id = extensionId(item.id);
      if (!id || !catalogVersion(item.version)) return [];
      return [{ generation, at, kind, id, version: item.version }];
    }
    // Exits of the shared Node process have no attributable owner.
    return kind === 'restart' || kind === 'disabled' || kind === 'start-failed' ? [{ generation, at, kind }] : [];
  });
}

function localLog(value: string) {
  const text = value.slice(0, 768).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ');
  if (/\b(?:authorization|bearer|password|passwd|token|api[ _-]?key|secret|cookie|private key)\b|(?:ghp_|github_pat_|sk-)[\w-]{8}/i.test(text))
    return 'Mensaje omitido por posible contenido sensible.';
  return text;
}

// All windows of the same profile append to one bounded history. Runtime
// logs, API errors and the active generation stay local to their own host.
export class IncidentHistory {
  private incidents: Incident[] = [];
  persistenceFailed = false;

  constructor(private ports: Pick<Ports, 'read' | 'write'>) {
    try { this.incidents = stored(ports.read()); } catch { this.persistenceFailed = true; }
  }

  append(item: Incident) {
    this.incidents.push(item);
    this.incidents = this.incidents.slice(-incidentLimit);
    this.persist();
  }

  clear() { this.incidents = []; this.persist(); }
  snapshot() { return this.incidents.map(item => ({ ...item })); }

  private persist() {
    try { this.ports.write(this.snapshot()); this.persistenceFailed = false; }
    catch { this.persistenceFailed = true; }
  }
}

/** Bounded local observations. Persistent records contain structured
 * incidents only. A new package version never inherits a missing API. */
export class ExtensionHealth {
  private generation = 0;
  private accepting = false;
  private lastStatus = '';
  private revision = 0;
  private owners = new Map<string, Owner>();
  private entries = new Map<string, Observations>();
  private logs: HealthLog[] = [];
  private activity = new Map<string, PackageActivity>();
  private readonly history: IncidentHistory;
  private dropped = 0;
  private now: () => number;

  constructor(private ports: Ports, shared?: IncidentHistory) {
    this.now = ports.now ?? Date.now;
    this.history = shared ?? new IncidentHistory(ports);
  }

  begin(descriptors: Owner[]) {
    this.activity.clear();
    this.owners = new Map(descriptors.map(({ id, version }) => [id, { id, version }]));
    for (const { id, version } of descriptors) if (this.entries.get(id)?.version !== version) this.entries.delete(id);
  }

  private changed() {
    this.revision++;
    this.ports.changed();
  }

  private incident(kind: Incident['kind'], owner?: Owner) {
    this.history.append({ kind, ...owner, generation: this.generation, at: this.now() });
    this.changed();
  }

  private entry(owner: Owner) {
    let item = this.entries.get(owner.id);
    if (!item) {
      if (this.entries.size >= 256) this.entries.delete(this.entries.keys().next().value!);
      item = { ...owner, missing: [], timeouts: 0, omitted: 0 };
      this.entries.set(owner.id, item);
    }
    return item;
  }

  record(result: Outcome) {
    if (!this.accepting || result.generation !== this.generation) return;
    const owner = this.owners.get(result.id);
    if (!owner) return;
    let item = this.activity.get(owner.id);
    if (!item) {
      if (this.activity.size >= 256) this.activity.delete(this.activity.keys().next().value!);
      item = { ...owner, areas: [] };
      this.activity.set(owner.id, item);
    }
    let count = item.areas.find(entry => entry.area === result.area);
    if (!count) {
      count = { area: result.area, completed: 0, failed: 0 };
      item.areas.push(count);
    }
    if (result.completed) count.completed++;
    else count.failed++;
    this.changed();
  }

  observe(event: ExtensionHostEvent) {
    if (event.type === 'state') {
      const { status, generation, lastError } = event.state;
      if (generation < this.generation || (generation === this.generation && status === this.lastStatus)) return;
      const previous = this.lastStatus;
      if (generation !== this.generation) { this.owners.clear(); this.activity.clear(); }
      this.generation = generation;
      this.lastStatus = status;
      this.accepting = status === 'starting' || status === 'running';
      if (status === 'disabled') this.incident('disabled');
      else if (status === 'restarting') this.incident('restart');
      else if (status === 'stopped' && previous === 'starting' && lastError) this.incident('start-failed');
      return;
    }
    if (!this.accepting || event.generation !== this.generation) return;
    if (event.type === 'notification') {
      const { method, extensionId: id, payload, gen } = event.envelope;
      if (method !== 'diagnostics.unsupportedApi' || gen !== this.generation || !id) return;
      const owner = this.owners.get(id);
      const data = payload as { api?: unknown; extensionId?: unknown };
      if (!owner || data?.extensionId !== id || typeof data.api !== 'string' || data.api.length > 144 ||
          !/^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*){0,4}$/.test(data.api)) return;
      const entry = this.entry(owner);
      const found = entry.missing.find(member => member.api === data.api);
      if (found) found.calls++;
      else if (entry.missing.length < 64) entry.missing.push({ api: data.api, calls: 1 });
      else entry.omitted++;
    } else if (event.type === 'separate-error') {
      const owner = this.owners.get(event.extensionId);
      if (owner) { this.owners.delete(owner.id); this.incident('isolated', owner); }
      return;
    } else if (event.type === 'request-timeout') {
      const owner = event.extensionId && this.owners.get(event.extensionId);
      if (!owner) return;
      this.entry(owner).timeouts++;
    } else if (event.type === 'logs') {
      for (const line of event.entries.slice(-200)) {
        const owner = line.extensionId && this.owners.get(line.extensionId);
        if (line.extensionId && !owner) continue;
        this.logs.push({
          ...(owner || {}), generation: this.generation, at: line.at,
          level: line.level, message: localLog(line.message),
        });
      }
      this.logs = this.logs.slice(-200);
    } else this.dropped++;
    this.changed();
  }

  clear() {
    this.logs = [];
    this.history.clear();
    this.entries.clear();
    this.activity.clear();
    this.dropped = 0;
    this.changed();
    return this.snapshot();
  }

  snapshot(): HealthSnapshot {
    return {
      revision: this.revision, apiVersion: FORGE_VSCODE_API_VERSION, dropped: this.dropped,
      persistenceFailed: this.history.persistenceFailed, logs: this.logs.map(line => ({ ...line })),
      incidents: this.history.snapshot(),
      activity: [...this.activity.values()].map(item => ({ ...item, areas: item.areas.map(area => ({ ...area })) })),
      entries: [...this.entries.values()].map(item => ({ ...item, missing: item.missing.map(m => ({ ...m })) })),
    };
  }
}
