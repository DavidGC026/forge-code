import path from 'path';
import { debugLimits, debugLine, debugNumber, debugText, emptyInspection, readValues } from '../../extensions/domain/debug-session';
import type { DapConnection } from './connection';
import { object } from './framing';

function rows(input: unknown, limit: number) {
  return Array.isArray(input) ? input.slice(0, limit).map(object) : [];
}
export class Inspection {
  private epoch = 0;
  private targets = new Map<number, string>();
  private references = new Set<number>();
  private state = emptyInspection();
  constructor(private wire: DapConnection, private workspace: string, private changed: () => void) {}

  snapshot() { return this.state; }
  clear() {
    this.epoch++;
    this.references.clear();
    this.targets.clear();
    this.state = emptyInspection();
  }
  target(id: number) {
    const file = this.targets.get(id);
    const frame = this.state.frames.find(frame => frame.id === id);
    if (file && frame) return {
      path: file, startLine: frame.line - 1, startCharacter: frame.column - 1,
      endLine: frame.line - 1, endCharacter: frame.column - 1,
    };
  }

  async load(requested?: number) {
    this.clear();
    const epoch = this.epoch;
    const body = await this.wire.request('threads').catch(() => ({ threads: [] }));
    if (epoch !== this.epoch) return false;
    const threads = rows(body.threads, debugLimits.threads).flatMap(item =>
      debugNumber(item.id) ? [{ id: item.id, name: debugText(item.name) || 'Hilo ' + item.id }] : []);
    if (requested !== undefined && !threads.some(item => item.id === requested))
      threads.unshift({ id: requested, name: 'Hilo ' + requested });
    this.state = { ...this.state, threads: threads.slice(0, debugLimits.threads) };
    if (!threads.length) { this.changed(); return false; }
    return this.thread(requested ?? threads[0].id);
  }

  async thread(id: number) {
    if (!this.state.threads.some(entry => entry.id === id)) return false;
    const epoch = ++this.epoch;
    this.targets.clear();
    this.references.clear();
    this.state = { threads: this.state.threads, thread: id, frames: [], scopes: [] };
    const body = await this.wire.request('stackTrace', { threadId: id, startFrame: 0, levels: debugLimits.frames });
    if (epoch !== this.epoch) return false;
    const frames = rows(body.stackFrames, debugLimits.frames).flatMap(frame => {
      if (!debugNumber(frame.id)) return [];
      const source = object(frame.source);
      const file = typeof source.path === 'string' && !source.path.includes('://') ? source.path : undefined;
      if (file) this.targets.set(frame.id, path.resolve(this.workspace, file));
      return [{ id: frame.id, name: debugText(frame.name) || 'Marco ' + frame.id, location: !!file,
        source: debugText(source.name) || (file && path.basename(file)),
        line: debugLine(frame.line), column: debugLine(frame.column) }];
    });
    this.state = { ...this.state, frames };
    if (!frames.length) { this.changed(); return true; }
    return this.frame(frames[0].id);
  }

  async frame(id: number) {
    if (!this.state.frames.some(frame => frame.id === id)) return false;
    const epoch = ++this.epoch;
    this.references.clear();
    this.state = { ...this.state, frame: id, scopes: [] };
    this.changed();
    const body = await this.wire.request('scopes', { frameId: id }).catch(() => ({ scopes: [] }));
    if (epoch !== this.epoch) return false;
    const scopes = await Promise.all(rows(body.scopes, debugLimits.scopes).map(async item => {
      const ref = debugNumber(item.variablesReference) ? item.variablesReference : 0;
      if (ref > 0) this.references.add(ref);
      const values = !ref || item.expensive ? [] : await this.variables(ref).catch(() => []);
      return { ref, name: debugText(item.name) || 'Variables', values };
    }));
    if (epoch !== this.epoch) return false;
    this.state = { ...this.state, scopes };
    this.changed();
    return true;
  }

  async variables(ref: number) {
    if (!this.references.has(ref)) return [];
    const epoch = this.epoch;
    const body = await this.wire.request('variables', { variablesReference: ref, start: 0, count: debugLimits.values });
    if (epoch !== this.epoch) return [];
    const values = readValues(rows(body.variables, debugLimits.values).map(item => ({ ...item, ref: item.variablesReference })));
    for (const value of values) if (value.ref > 0 && this.references.size < 4096) this.references.add(value.ref);
    return values;
  }
}
