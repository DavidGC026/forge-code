import { coverageFile, coverageLimits, coverageReport, type CoveragePoint, type CoverageFile } from '../extensions/domain/test-coverage';
import { resourcePath } from './vscode-api/resource-uri';
import { CancellationTokenSource, type Position, type Range } from './vscode-api/primitives';
import type { CoverageDetail, CoverageRun, FileCoverage } from './vscode-api/test-coverage';
import type { RunProfile } from './vscode-api/test-types';

type RecordRef = { file: FileCoverage; summary: CoverageFile; run: CoverageRun; profile?: RunProfile };
type Load = { record: RecordRef; token: CancellationTokenSource };

function details(input: readonly CoverageDetail[]) {
  const points: CoveragePoint[] = [];
  let truncated = false;
  const append = (kind: CoveragePoint['kind'], hits: number | boolean, location: Position | Range, label?: string) => {
    const start = 'start' in location ? location.start : location;
    const end = 'end' in location ? location.end : location;
    points.push({ kind, hits, label, startLine: start.line, startCharacter: start.character,
      endLine: end.line, endCharacter: end.character });
  };
  for (const value of input.slice(0, coverageLimits.points)) {
    if (points.length >= coverageLimits.points) { truncated = true; break; }
    if (!value?.location) continue;
    if ('name' in value) append('declaration', value.executed, value.location, value.name);
    else {
      append('statement', value.executed, value.location);
      if (Array.isArray(value.branches)) for (const branch of value.branches) {
        if (points.length >= coverageLimits.points) { truncated = true; break; }
        append('branch', branch.executed, branch.location ?? value.location, branch.label);
      }
    }
  }
  return coverageReport({ points, truncated: truncated || input.length > coverageLimits.points });
}

/** Keep extension objects in their original host. Detailed coverage often
 * uses a WeakMap keyed by the exact FileCoverage returned by addCoverage. */
export class TestCoverage {
  private files = new Map<string, RecordRef>();
  private next = 1;
  truncated = false;
  private loading?: Load;
  constructor(private changed: () => void) {}

  snapshot() { return [...this.files.values()].map(entry => entry.summary); }

  add(file: FileCoverage, run: CoverageRun, profile?: RunProfile) {
    if (file?.uri?.scheme !== 'file' || file.uri.authority || file.uri.query || file.uri.fragment) return;
    const path = resourcePath(file.uri);
    if (!path || path.length > 4096) return;
    if (this.files.size >= coverageLimits.files && !this.files.has(path)) {
      this.truncated = true;
      this.changed();
      return;
    }
    const label = path.split(/[\\/]/).pop()!;
    const summary = coverageFile({ key: this.next++, label, statements: file.statementCoverage,
      branches: file.branchCoverage, declarations: file.declarationCoverage });
    if (!summary) return;
    if (this.loading && this.files.get(path) === this.loading.record) this.cancel();
    this.files.set(path, { file, run, profile, summary });
    this.changed();
  }

  async open(key: number) {
    const found = [...this.files].find(([, item]) => item.summary.key === key);
    if (!found) return false;
    const [path, record] = found;
    this.cancel();
    const token = new CancellationTokenSource();
    const loading = this.loading = { record, token };
    const timer = setTimeout(() => token.cancel(), coverageLimits.timeout);
    try {
      const stopped = new Promise<null>(resolve => token.token.onCancellationRequested(() => resolve(null)));
      const load = record.profile?.loadDetailedCoverage;
      const raw = load ? await Promise.race([
        load.call(record.profile, record.run, record.file, token.token), stopped,
      ]) : [];
      if (token.token.isCancellationRequested || this.files.get(path) !== record || !Array.isArray(raw)) return false;
      const coverage = details(raw);
      const point = coverage.points.find(p => !p.hits) ?? coverage.points[0];
      return { path, coverage, startLine: point?.startLine ?? 0, startCharacter: point?.startCharacter ?? 0,
        endLine: point?.endLine ?? 0, endCharacter: point?.endCharacter ?? 0 };
    } catch { return false; }
    finally {
      clearTimeout(timer);
      if (this.loading === loading) this.loading = undefined;
      token.dispose();
    }
  }

  cancel() {
    const loading = this.loading;
    this.loading = undefined;
    loading?.token.cancel();
  }

  release(run?: CoverageRun, profile?: RunProfile) {
    if (!run && !profile) this.truncated = false;
    for (const [key, item] of this.files) {
      if ((run && item.run !== run) || (profile && item.profile !== profile)) continue;
      this.files.delete(key);
      if (this.loading?.record === item) this.cancel();
    }
    this.changed();
  }
}
