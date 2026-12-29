import { coverageReport, type CoverageReport } from '../domain/test-coverage';
import { executionTarget, type LocationAccess } from './execution-target';
import {
  readTestView, testLimits, validKey, type Controller, type TestRequest, type TestUpdate, type TestSnapshot,
} from '../domain/testing';

type Options = LocationAccess & {
  changed(): void;
  send(owner: string, request: TestRequest): Promise<unknown>;
};
type Entry = { view: Controller; handle: number; revision: number };

function command(query: TestRequest, entry: Entry): TestRequest | undefined {
  const controller = entry.handle;
  const { items, profiles, busy, running, refresh } = entry.view;
  const action = query.action;
  if (action === 'cancel') return { controller, action };
  if (action === 'clear' && !running && !busy) return { controller, action };
  if (action === 'refresh' && refresh && !running && !busy) return { controller, action };
  const item = 'item' in query && query.item !== undefined ? items.find(row => row.key === query.item) : undefined;
  if ('item' in query && query.item !== undefined && !item) return;
  if (action === 'coverage' && entry.view.coverage?.some(file => file.key === query.file))
    return { controller, action, file: query.file };
  if (action === 'open' && item?.source) return { controller, action, item: item.key };
  if (busy || running) return;
  if (action === 'resolve' && item?.expandable) return { controller, action, item: item.key };
  if (!('profile' in query)) return;
  const profile = profiles.find(profile => profile.key === query.profile);
  if (!profile) return;
  if (action === 'configure' && profile.configure) return { controller, action, profile: profile.key };
  if (action === 'run' && (!item || !profile.tag || item.tags.includes(profile.tag))) {
    if (query.continuous && (!profile.continuous || query.continuous !== true)) return;
    return { controller, action, profile: profile.key, item: item?.key, continuous: query.continuous === true };
  }
}

export class TestService {
  private owners = new Set<string>();
  private entries = new Map<number, Entry>();
  private next = 1;
  private revision = 0;
  constructor(private options: Options) {}

  begin(owners: string[]) {
    this.owners = new Set(owners);
    this.entries.clear();
    this.changed();
  }
  release(owner: string) {
    this.owners.delete(owner);
    const size = this.entries.size;
    for (const [key, item] of this.entries) if (item.view.owner === owner) this.entries.delete(key);
    if (size !== this.entries.size) this.changed();
  }

  private changed() { this.revision++; this.options.changed(); }
  private allowed() { return this.options.trusted() && !!this.options.workspace(); }
  snapshot(): TestSnapshot {
    return { revision: this.revision, controllers: this.allowed() ? Array.from(this.entries.values(), item => item.view) : [] };
  }

  update(owner: string, payload: TestUpdate) {
    if (!this.owners.has(owner) || !this.allowed() || !validKey(payload?.handle) || !validKey(payload.revision)) return false;
    const { handle, revision } = payload;
    const previous = [...this.entries.values()].find(entry => entry.view.owner === owner && entry.handle === handle);
    if (previous && previous.revision >= revision) return false;
    if (payload.data === undefined) {
      if (!previous) return false;
      this.entries.delete(previous.view.key);
    } else {
      if (!previous && this.entries.size >= testLimits.controllers) return false;
      const data = readTestView(payload.data);
      if (!data) return false;
      const key = previous?.view.key ?? this.next++;
      this.entries.set(key, { view: { key, owner, ...data }, handle, revision });
    }
    this.changed();
    return true;
  }

  async request(query: TestRequest) {
    const entry = this.entries.get(query?.controller);
    if (!entry || !this.allowed()) return false;
    const payload = command(query, entry);
    if (!payload) return false;
    const { owner, key } = entry.view;
    try {
      const response = await this.options.send(owner, payload);
      if (!this.allowed() || !this.entries.has(key)) return false;
      if (query.action !== 'open' && query.action !== 'coverage') return response === true;
      const target = await executionTarget(this.options, owner, response);
      const current = this.entries.get(key);
      if (!target || !current) return false;
      if (query.action !== 'coverage') return target;
      if (!current.view.coverage?.some(file => file.key === query.file)) return false;
      return { ...target, coverage: coverageReport((response as { coverage?: CoverageReport }).coverage) };
    } catch { return false; }
  }
}
