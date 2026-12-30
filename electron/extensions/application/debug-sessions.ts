import { stripVTControlCharacters } from 'util';
import type { ActiveDebug, DebugSummary, DebugUpdate } from '../domain/debug';
import { debugLimits, emptyInspection, readDebugState, type DebugPoint } from '../domain/debug-session';

export type DebugEntry = {
  view: ActiveDebug;
  handle: number;
  after?: string;
  hook?: AbortController;
  output: string;
  verified: DebugPoint[];
};

function output(text: unknown) {
  return typeof text === 'string' ? stripVTControlCharacters(text.slice(-debugLimits.output))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '') : '';
}

/** Public keys belong to the window. An extension can address only its own
 * private handles, even if other extensions reuse the same handle. */
export class DebugSessions {
  readonly entries = new Map<number, DebugEntry>();
  active?: DebugEntry;
  lastOutput = '';

  reset() {
    for (const entry of this.entries.values()) entry.hook?.abort();
    this.entries.clear();
    this.active = undefined;
    this.lastOutput = '';
  }

  find(owner: string, handle: number) {
    for (const entry of this.entries.values()) {
      if (entry.view.owner === owner && entry.handle === handle) return entry;
    }
  }
  has(entry: DebugEntry) { return this.entries.get(entry.view.key) === entry; }
  get full() { return this.entries.size >= debugLimits.sessions; }

  open(key: number, owner: string, handle: number, type: string, name: string, after?: string) {
    if (this.full || this.find(owner, handle)) return;
    // Don't run a configuration on top of its own build/cleanup task.
    for (const { hook, view } of this.entries.values()) {
      if (hook && view.owner === owner && view.type === type && view.name === name) return;
    }
    const entry: DebugEntry = { handle, after, output: '', verified: [], view: {
      owner, key, type, name, ...emptyInspection(), phase: 'starting',
      sequence: 0, canStepBack: false, canRestart: false,
    } };
    this.entries.set(key, entry);
    this.active = entry;
    this.lastOutput = '';
    return entry;
  }

  state(entry: DebugEntry, change: Extract<DebugUpdate, { kind: 'state' }>, points: DebugPoint[]) {
    const state = readDebugState(change.state);
    if (!state || state.sequence < entry.view.sequence || !Array.isArray(change.verified)) return false;
    entry.view = { ...entry.view, ...state };
    const verified = change.verified.slice(0, debugLimits.points);
    entry.verified = points.map(point => {
      const known = verified.find(item => item?.line === point.line && item?.path === point.path);
      return { ...point, verified: known && known.verified === true };
    });
    entry.output = output(change.output);
    return true;
  }

  ending(entry: DebugEntry, value: unknown) {
    entry.output = output(value);
    entry.verified = [];
  }

  close(entry: DebugEntry) {
    if (!this.has(entry)) return;
    this.entries.delete(entry.view.key);
    if (entry !== this.active) return;
    const all = [...this.entries.values()];
    this.active = all[all.length - 1];
    if (!this.active) this.lastOutput = entry.output;
  }

  list(): DebugSummary[] {
    return Array.from(this.entries.values(), ({ view: { key, type, name, owner, phase } }) =>
      ({ key, type, name, owner, phase }));
  }
}
