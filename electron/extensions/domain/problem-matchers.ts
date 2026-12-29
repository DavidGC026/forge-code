import type { DiagnosticItem } from './diagnostics';

export const captureFields = [
  'file', 'line', 'column', 'endLine', 'endColumn', 'location', 'message', 'code', 'severity',
] as const;
export type CaptureField = typeof captureFields[number];
export type Pattern = { regexp: string; loop?: boolean; kind?: 'file' | 'location' } & Partial<Record<CaptureField, number>>;
export type NamedPattern = { name: string; patterns: Pattern[] };
type Mode = 'absolute' | 'relative' | 'autoDetect';
export type NamedMatcher = {
  name: string; source?: string; owner?: string; severity?: string; base?: string;
  fileLocation?: Mode | [Mode, string]; pattern?: string | Pattern[];
};
export type Matcher = Omit<NamedMatcher, 'pattern'> & { pattern: Pattern[] };
export type ProblemContributions = { problemPatterns?: NamedPattern[]; problemMatchers?: NamedMatcher[] };
export const problemLimits = {
  contributions: 64, lines: 25000, lineLength: 8192, output: 1024 * 1024, items: 1000, files: 128,
};

const id = (text: unknown): text is string => typeof text === 'string' && /^[\w.-]{1,128}$/.test(text);
const reference = (text: unknown) => typeof text === 'string' && text[0] === '$' && id(text.slice(1));
const mode = (key: unknown): key is Mode => key === 'relative' || key === 'absolute' || key === 'autoDetect';

function patterns(raw: unknown) {
  const values = Array.isArray(raw) ? raw : [raw];
  if (!values.length || values.length > 12) return;
  const result: Pattern[] = [];
  for (const item of values) {
    if (typeof item?.regexp !== 'string' || !item.regexp || item.regexp.length > 2048) return;
    const pattern: Pattern = { regexp: item.regexp };
    if (item.kind === 'file' || item.kind === 'location') pattern.kind = item.kind;
    for (const key of captureFields) {
      const index = item[key];
      if (index === undefined) continue;
      if (!Number.isInteger(index) || index < 0 || index > 128) return;
      pattern[key] = index;
    }
    if (item.loop === true && result.length && result.length === values.length - 1) pattern.loop = true;
    if (values.length === 1) {
      pattern.file ??= 1;
      if (pattern.kind !== 'file' && pattern.location === undefined) {
        pattern.line ??= 2;
        pattern.column ??= 3;
      }
      pattern.message ??= pattern.kind === 'file' ? 2 : pattern.location === undefined ? 4 : 3;
    }
    result.push(pattern);
  }
  return result;
}

/** Keep regexes as data here. Only the worker evaluates contributed patterns. */
export function readProblemPatterns(raw: unknown) {
  const result: NamedPattern[] = [];
  if (Array.isArray(raw)) for (const value of raw.slice(0, problemLimits.contributions)) {
    if (!id(value?.name)) continue;
    const list = patterns(value.patterns ?? value);
    if (list) result.push({ name: value.name, patterns: list });
  }
  return result;
}

export function readProblemMatchers(raw: unknown) {
  const result: NamedMatcher[] = [];
  if (Array.isArray(raw)) for (const value of raw.slice(0, problemLimits.contributions)) {
    if (!id(value?.name)) continue;
    const item: NamedMatcher = { name: value.name };
    if (reference(value.base)) item.base = value.base;
    if (value.pattern !== undefined) {
      item.pattern = reference(value.pattern) ? value.pattern : patterns(value.pattern);
      if (!item.pattern) continue;
    } else if (!item.base) continue;
    for (const key of ['source', 'owner', 'severity'] as const) {
      if (typeof value[key] === 'string') item[key] = value[key].replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 128);
    }
    const file = value.fileLocation;
    if (mode(file)) item.fileLocation = file;
    else if (Array.isArray(file) && mode(file[0]) && typeof file[1] === 'string' && file[1].length < 1024)
      item.fileLocation = [file[0], file[1]];
    else if (file !== undefined) continue;
    result.push(item);
  }
  return result;
}

const builtin: Matcher[] = [
  { name: 'tsc', source: 'tsc', fileLocation: 'autoDetect', pattern: [
    { regexp: '^(.+?)\\((\\d+),(\\d+)\\)\\s*:\\s*(error|warning|info)\\s+(TS\\d+)\\s*:\\s*(.+)$',
      file: 1, line: 2, column: 3, severity: 4, code: 5, message: 6 },
  ] },
  { name: 'gcc', source: 'gcc', fileLocation: 'autoDetect', pattern: [
    { regexp: '^(.+?):(\\d+):(?:(\\d+):)?\\s*(fatal error|error|warning|note|info):\\s*(.+)$',
      file: 1, line: 2, column: 3, severity: 4, message: 5 },
  ] },
  { name: 'eslint-compact', source: 'eslint', fileLocation: 'autoDetect', pattern: [
    { regexp: '^(.+?): line (\\d+), col (\\d+), (\\w+) - (.+?)(?: \\(([^)]+)\\))?$',
      file: 1, line: 2, column: 3, severity: 4, message: 5, code: 6 },
  ] },
  { name: 'eslint-stylish', source: 'eslint', fileLocation: 'absolute', pattern: [
    { regexp: '^((?:[A-Za-z]:)?[\\\\/].+)$', file: 1 },
    { regexp: '^\\s+(\\d+):(\\d+)\\s+(warning|error|info)\\s+(.+?)(?:\\s{2,}(\\S+))?\\s*$',
      line: 1, column: 2, severity: 3, message: 4, code: 5, loop: true },
  ] },
  { name: 'msCompile', source: 'MSBuild', fileLocation: 'autoDetect', pattern: [
    { regexp: '^(?:\\d+>)?(.+?)\\(([\\d, ]+)\\)\\s*:\\s*(error|warning|info)\\s+(\\S+)\\s*:\\s*(.+)$',
      file: 1, location: 2, severity: 3, code: 4, message: 5 },
  ] },
];

export function resolveMatchers(record: ProblemContributions, refs: string[]) {
  const stack = new Set<string>();
  function resolve(key: string): Matcher | undefined {
    if (stack.has(key) || stack.size >= 8) return;
    const entry = record.problemMatchers?.find(item => item.name === key);
    if (!entry) return builtin.find(item => item.name === (key === 'tsc-watch' ? 'tsc' : key));
    stack.add(key);
    const base = entry.base ? resolve(entry.base.slice(1)) : undefined;
    stack.delete(key);
    if (entry.base && !base) return;
    const definition = entry.pattern ?? base?.pattern;
    const pattern = typeof definition === 'string'
      ? record.problemPatterns?.find(item => item.name === definition.slice(1))?.patterns : definition;
    if (pattern?.length) return { ...base, ...entry, pattern };
  }
  const result: Matcher[] = [];
  for (const key of new Set(refs.slice(0, 16))) {
    if (typeof key !== 'string') continue;
    const name = key.replace(/^\$/, '');
    const item = id(name) && resolve(name);
    if (item) result.push(item);
  }
  return result;
}

export type Found = { matcher: number; file: string; item: DiagnosticItem };
export type ParseInput = { output: string; matchers: Matcher[] };
