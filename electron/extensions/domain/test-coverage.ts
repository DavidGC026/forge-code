import { validSpan, type Span } from './diagnostics';

export const coverageLimits = { files: 256, points: 2048, runs: 32, count: 1_000_000_000, timeout: 12_000 };
export type CoverageCount = { covered: number; total: number };
export type CoverageFile = {
  key: number; label: string; statements: CoverageCount; branches?: CoverageCount; declarations?: CoverageCount;
};
export type CoveragePoint = Span & {
  kind: 'statement' | 'branch' | 'declaration'; hits: boolean | number; label?: string;
};
export type CoverageReport = { points: CoveragePoint[]; truncated: boolean };

function count(value?: CoverageCount): CoverageCount | undefined {
  if (value && Number.isSafeInteger(value.covered) && value.covered >= 0 && value.covered <= value.total &&
      Number.isSafeInteger(value.total) && value.total <= coverageLimits.count)
    return { covered: value.covered, total: value.total };
}
function text(value: unknown) {
  return typeof value === 'string' ? value.slice(0, 200).replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() : '';
}

export function coverageFile(raw: CoverageFile): CoverageFile | undefined {
  const label = text(raw?.label);
  const statements = count(raw?.statements);
  if (!label || /[/\\]/.test(label) || !Number.isSafeInteger(raw?.key) || raw.key <= 0 || !statements) return;
  return { key: raw.key, label, statements, branches: count(raw.branches), declarations: count(raw.declarations) };
}

export function coverageFiles(input: unknown) {
  const files: CoverageFile[] = [];
  if (!Array.isArray(input)) return files;
  const keys = new Set<number>();
  for (const raw of input.slice(0, coverageLimits.files)) {
    const file = coverageFile(raw);
    if (!file || keys.has(file.key)) continue;
    keys.add(file.key);
    files.push(file);
  }
  return files;
}

export function coverageReport(input?: CoverageReport): CoverageReport {
  const points: CoveragePoint[] = [];
  if (!Array.isArray(input?.points)) return { points, truncated: false };
  for (const value of input.points.slice(0, coverageLimits.points)) {
    if (!value || !validSpan(value) || !['statement', 'branch', 'declaration'].includes(value.kind)) continue;
    const { hits, kind, startLine, endLine, startCharacter, endCharacter } = value;
    if (typeof hits !== 'boolean' && (!Number.isSafeInteger(hits) || hits < 0)) continue;
    points.push({ hits, kind, startLine, startCharacter, endLine, endCharacter, label: text(value.label) || undefined });
  }
  return { points, truncated: !!input.truncated || input.points.length > coverageLimits.points };
}
