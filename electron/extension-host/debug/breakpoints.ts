import path from 'path';
import { SourceBreakpoint, FunctionBreakpoint, type Breakpoint, type Message } from '../vscode-api/debug-types';
import { debugLimits, type DebugPoint } from '../../extensions/domain/debug-session';
import { resourcePath } from '../vscode-api/resource-uri';
import type { DapConnection } from './connection';
import { object } from './framing';

type Entry = { id?: string; data: Message };

export class SessionBreakpoints {
  private protocol = new Map<string, Message>();
  private sent = new Set<string>();
  private functions = false;
  private revision = 0;
  private active: DebugPoint[] = [];
  constructor(private wire: DapConnection, private changed: () => void) {}

  cancel() { this.revision++; }
  snapshot() { return this.active; }
  get(item: Breakpoint) { return this.protocol.get(item.id); }
  async sync(points: DebugPoint[], declared: Breakpoint[], capabilities: Message) {
    const revision = ++this.revision;
    const groups = new Map<string, Entry[]>();
    const functions: Entry[] = [];
    const add = (file: string, entry: Entry) => {
      if (!groups.has(file)) groups.set(file, []);
      const group = groups.get(file)!;
      if (!entry.id && group.some(row => row.data.line === entry.data.line)) return;
      group.push(entry);
    };
    for (const point of declared.slice(0, debugLimits.points)) {
      if (!point.enabled) continue;
      const options = { condition: point.condition, hitCondition: point.hitCondition, logMessage: point.logMessage };
      if (point instanceof FunctionBreakpoint) functions.push({ id: point.id, data: { ...options, name: point.functionName } });
      if (point instanceof SourceBreakpoint) {
        const start = point.location.range.start;
        add(resourcePath(point.location.uri), { id: point.id, data: {
          ...options, line: start.line + 1, column: start.character + 1,
        } });
      }
    }
    for (const point of points.slice(0, debugLimits.points)) add(point.path, { data: { line: point.line } });
    const previous = this.sent;
    this.sent = new Set(groups.keys());
    for (const file of previous) if (!groups.has(file)) groups.set(file, []);
    const protocol = new Map<string, Message>();
    const verified: DebugPoint[] = [];
    const collect = (response: Message, entries: Entry[], file?: string) => {
      const results = Array.isArray(response.breakpoints) ? response.breakpoints : [];
      entries.forEach((entry, index) => {
        const value = object(results[index]);
        if (entry.id) protocol.set(entry.id, value);
        if (file && typeof entry.data.line === 'number')
          verified.push({ path: file, line: entry.data.line, verified: !!value.verified });
      });
    };
    for (const [file, entries] of groups) {
      if (this.revision !== revision) return;
      const response = await this.wire.request('setBreakpoints', {
        source: { path: file, name: path.basename(file) }, sourceModified: false,
        breakpoints: entries.map(entry => entry.data), lines: entries.map(entry => entry.data.line),
      }).catch(() => ({}));
      collect(response, entries, file);
    }
    if (this.revision !== revision) return;
    if (capabilities.supportsFunctionBreakpoints && (this.functions || functions.length)) {
      this.functions = !!functions.length;
      const response = await this.wire.request('setFunctionBreakpoints', { breakpoints: functions.map(row => row.data) })
        .catch(() => ({}));
      collect(response, functions);
    }
    if (revision !== this.revision) return;
    this.protocol = protocol;
    this.active = verified;
    this.changed();
  }
}
