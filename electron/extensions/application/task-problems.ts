import path from 'path';
import type { TaskRun } from '../domain/tasks';
import { problemLimits, resolveMatchers, type Matcher, type ProblemContributions, type Found, type ParseInput } from '../domain/problem-matchers';
import { sanitizeDiagnostic, type DiagnosticGroup } from '../domain/diagnostics';

type Options = {
  trusted(): boolean;
  workspace(): string | null;
  authorise(owner: string, path: string): Promise<string>;
  file(path: string): Promise<boolean>;
  publish(groups: DiagnosticGroup[]): void;
  parse(input: ParseInput, signal: AbortSignal): Promise<Found[] | null>;
};
export type TaskMonitor = { data(text: string): void; end(complete: boolean): void };
type Collection = { source: AbortController; groups: DiagnosticGroup[] };

function inside(root: string, target: string) {
  const rel = path.relative(root, target);
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function resolveFile(file: string, rule: Matcher, root: string, cwd: string) {
  if (!file || !rule || /[\p{Cc}\p{Cf}]/u.test(file) || file.includes('://')) return;
  const setting = rule.fileLocation;
  const mode = Array.isArray(setting) ? setting[0] : setting;
  const absolute = path.isAbsolute(file);
  if ((mode === 'absolute' && !absolute) || (mode === 'relative' && absolute)) return;
  const base = Array.isArray(setting) ? setting[1].replace(/\$\{(workspaceFolder|workspaceRoot|cwd)\}/g,
    (_, key) => key === 'cwd' ? cwd : root) : undefined;
  return path.resolve(root, base ?? (mode === 'relative' ? root : cwd), file);
}

/** Each execution replaces only the previous results of that task.
 * An older worker or filesystem lookup can never restore stale entries. */
export class TaskProblems {
  private records = new Map<string, ProblemContributions>();
  private current = new Map<string, Collection>();
  constructor(private options: Options) {}

  begin(records: ({ id: string } & ProblemContributions)[]) {
    for (const entry of this.current.values()) entry.source.abort();
    this.current.clear();
    this.records = new Map(records.map(record => [record.id, record]));
    this.options.publish([]);
  }
  private publish() {
    const groups: DiagnosticGroup[] = [];
    let count = 0, size = 0;
    for (const collection of [...this.current.values()].reverse()) {
      for (const group of collection.groups) {
        count += group.items.length;
        size += group.items.reduce((sum, item) => sum + item.message.length, 0);
        if (count > 5000 || size > 2_000_000) return this.options.publish(groups);
        groups.push(group);
      }
    }
    this.options.publish(groups);
  }

  start(card: TaskRun, refs: string[], report: (count: number | null) => void) {
    const { owner, type, name, source } = card;
    const root = this.options.workspace();
    const record = this.records.get(owner);
    if (!record || !root || !this.options.trusted()) return;
    const key = JSON.stringify([owner, type, name, source]);
    const old = this.current.get(key);
    old?.source.abort();
    this.current.delete(key);
    const matchers = resolveMatchers(record, refs);
    if (!matchers.length) {
      if (old) this.publish();
      return;
    }
    const entry: Collection = { groups: [], source: new AbortController() };
    if (this.current.size >= 24) {
      const [oldest, expired] = this.current.entries().next().value!;
      expired.source.abort();
      this.current.delete(oldest);
    }
    this.current.set(key, entry);
    this.publish();
    const signal = entry.source.signal;
    const valid = () => !signal.aborted && this.options.trusted() && this.options.workspace() === root;
    const collect = async (output: string, cwd: string) => {
      const result = await this.options.parse({ output, matchers }, signal);
      if (!valid()) return;
      if (!result) return report(null);
      const realRoot = await this.options.authorise(owner, root);
      const files = new Map<string, DiagnosticGroup | null>();
      let count = 0;
      for (const item of result.slice(0, problemLimits.items)) {
        if (!valid()) return;
        const target = resolveFile(item.file, matchers[item.matcher], root, cwd);
        const problem = sanitizeDiagnostic(item.item);
        if (!target || !problem || (!inside(root, target) && !inside(realRoot, target))) continue;
        if (!files.has(target)) {
          if (files.size >= problemLimits.files) continue;
          files.set(target, null);
          try {
            const real = await this.options.authorise(owner, target);
            if (!inside(realRoot, real) || !await this.options.file(real)) continue;
            const uri = path.join(root, path.relative(realRoot, real));
            files.set(target, { owner, version: null, uri, items: [] });
          } catch { continue; }
        }
        const group = files.get(target);
        if (group) { group.items.push(problem); count++; }
      }
      if (!valid()) return;
      entry.groups = [...files.values()].filter((group): group is DiagnosticGroup => !!group);
      this.publish();
      report(count);
    };
    return (cwd: string): TaskMonitor => {
      let output = '', ended = false;
      return {
        data(text) {
          if (signal.aborted || ended || output.length >= problemLimits.output) return;
          output += text.slice(0, problemLimits.output - output.length);
        },
        end(complete) {
          if (ended) return;
          ended = true;
          if (complete && valid()) void collect(output, cwd).catch(() => { if (valid()) report(null); });
          output = '';
        },
      };
    };
  }
}
