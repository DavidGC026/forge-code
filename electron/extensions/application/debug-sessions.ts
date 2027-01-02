import { stripVTControlCharacters } from 'util';
import type { ActiveDebug, DebugSummary, DebugUpdate } from '../domain/debug';
import { debugLimits, emptyInspection, readDebugState, type DebugPoint } from '../domain/debug-session';
import type { CompoundRun } from './debug-compounds';

export type DebugEntry = {
  view: ActiveDebug;
  handle: number;
  after?: string;
  hook?: AbortController;
  output: string;
  verified: DebugPoint[];
  parent?: DebugEntry;
  /** Shared by a session and all its descendants, also after the first ends. */
  tree: number;
  run?: CompoundRun;
  /** The session whose console receives this output. */
  sink?: DebugEntry;
};
type NewSession = {
  key: number; owner: string; handle: number; type: string; name: string;
  after?: string; parent?: DebugEntry; merged?: boolean; run?: CompoundRun;
};

function output(text: unknown) {
  return typeof text === 'string' ? stripVTControlCharacters(text.slice(-debugLimits.output))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '') : '';
}
function related(one: DebugEntry, other: DebugEntry) {
  return one.tree === other.tree || (!!one.run && one.run === other.run);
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
  get free() { return debugLimits.sessions - this.entries.size; }
  get output() { return this.active ? (this.active.sink ?? this.active).output : this.lastOutput; }
  clearOutput(entry?: DebugEntry) {
    if (entry) (entry.sink ?? entry).output = '';
    else this.lastOutput = '';
  }
  group(run: CompoundRun) { return [...this.entries.values()].filter(entry => entry.run === run); }

  open({ key, owner, handle, type, name, after, parent, merged, run = parent?.run }: NewSession) {
    if (this.free <= 0 || this.find(owner, handle)) return;
    // Don't run a configuration on top of its own build/cleanup task.
    for (const { hook, view } of this.entries.values()) {
      if (hook && view.owner === owner && view.type === type && view.name === name) return;
    }
    const entry: DebugEntry = { handle, after, output: '', verified: [], parent, run, tree: parent?.tree ?? key,
      sink: merged ? parent?.sink ?? parent : undefined, view: {
        owner, key, type, name, ...emptyInspection(), phase: 'starting',
        sequence: 0, canStepBack: false, canRestart: false,
      } };
    this.entries.set(key, entry);
    if (this.opens(entry)) this.active = entry;
    this.lastOutput = '';
    return entry;
  }

  /** The user chooses configurations, but not child sessions. Those never
   * replace an unrelated session or one which is already paused. */
  private opens(entry: DebugEntry) {
    const { active } = this;
    if (!active) return true;
    return related(active, entry) ? active.view.phase !== 'paused' : !entry.parent;
  }

  /** Returns whether the selection moved to this entry. Related sessions
   * share the controls, so the one which stops takes them. */
  state(entry: DebugEntry, change: Extract<DebugUpdate, { kind: 'state' }>, points: DebugPoint[]) {
    const state = readDebugState(change.state);
    if (!state || state.sequence < entry.view.sequence || !Array.isArray(change.verified)) return;
    const paused = state.phase === 'paused' && entry.view.phase !== 'paused';
    entry.view = { ...entry.view, ...state };
    const verified = change.verified.slice(0, debugLimits.points);
    entry.verified = points.map(point => {
      const known = verified.find(item => item?.line === point.line && item?.path === point.path);
      return { ...point, verified: known && known.verified === true };
    });
    entry.output = output(change.output);
    const { active } = this;
    const moves = paused && !!active && active !== entry && active.view.phase !== 'paused' && related(active, entry);
    if (moves) this.active = entry;
    return { moved: moves };
  }

  ending(entry: DebugEntry, value: unknown) {
    entry.output = output(value);
    entry.verified = [];
  }

  close(entry: DebugEntry) {
    if (!this.has(entry)) return;
    this.entries.delete(entry.view.key);
    for (const other of this.entries.values()) if (other.sink === entry) {
      other.sink = undefined;
      other.output = entry.output;
    }
    if (entry !== this.active) return;
    const all = [...this.entries.values()];
    this.active = all[all.length - 1];
    if (!this.active) this.lastOutput = entry.output;
  }

  /** Children follow their parent. A child whose parent ended moves to the
   * first level. */
  list(): DebugSummary[] {
    const rows: DebugSummary[] = [];
    const all = [...this.entries.values()];
    const add = (entry: DebugEntry, depth: number) => {
      const { view: { key, type, name, owner, phase }, run } = entry;
      rows.push({ key, type, name, owner, phase, depth, ...(run && { group: { name: run.name, stopAll: run.stopAll } }) });
      for (const child of all) if (child.parent === entry) add(child, depth + 1);
    };
    for (const entry of all) if (!entry.parent || !this.has(entry.parent)) add(entry, 0);
    return rows;
  }
}
