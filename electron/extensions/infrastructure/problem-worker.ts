import { parentPort, workerData } from 'worker_threads';
import { stripVTControlCharacters } from 'util';
import { captureFields, problemLimits, type CaptureField, type Matcher, type Found, type ParseInput } from '../domain/problem-matchers';
import { sanitizeDiagnostic } from '../domain/diagnostics';

type Captures = Partial<Record<CaptureField, string>>;

function severity(value?: string) {
  switch (value?.trim().toLowerCase()) {
    case 'warning': case 'warn': case 'w': return 1;
    case 'info': case 'information': case 'note': case 'i': return 2;
    case 'hint': return 3;
    default: return 0;
  }
}
function number(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  return /^\d{1,9}$/.test(value.trim()) ? Math.max(0, Number(value) - 1) : -1;
}
function problem(data: Captures, rule: Matcher, matcher: number): Found | undefined {
  const file = data.file?.trim();
  const message = data.message?.trim();
  if (!file || !message || file.length > 4096 || /[\p{Cc}\p{Cf}]/u.test(file)) return;
  const location = data.location?.split(',') ?? [];
  const whole = rule.pattern[0].kind === 'file';
  const startLine = whole ? 0 : number(location[0] ?? data.line, -1);
  const startCharacter = whole ? 0 : number(location[1] ?? data.column, 0);
  const endLine = number(location[2] ?? data.endLine, startLine);
  const endCharacter = number(location[3] ?? data.endColumn, startCharacter + 1);
  const item = sanitizeDiagnostic({
    startLine, startCharacter, endLine, endCharacter,
    message, severity: severity(data.severity ?? rule.severity),
    code: data.code?.trim(), source: rule.source || rule.owner || rule.name,
  });
  if (item) return { file, matcher, item };
}

function parse({ output, matchers }: ParseInput) {
  const results: Found[] = [];
  const lines = stripVTControlCharacters(output).split(/\r\n?|\n/, problemLimits.lines);
  let size = 0;
  for (const [matcher, rule] of matchers.entries()) {
    let regexes: RegExp[];
    try { regexes = rule.pattern.map(pattern => new RegExp(pattern.regexp)); }
    catch { continue; }
    let index = 0;
    let previous: Captures = {};
    for (const line of lines) {
      if (line.length > problemLimits.lineLength) { previous = {}; index = 0; continue; }
      let hit = regexes[index].exec(line);
      if (!hit && index) {
        previous = {};
        index = 0;
        hit = regexes[index].exec(line);
      }
      if (!hit) continue;
      const pattern = rule.pattern[index];
      const data = { ...previous };
      for (const field of captureFields) {
        const column = pattern[field];
        if (column !== undefined && hit[column] !== undefined) data[field] = hit[column];
      }
      if (index < regexes.length - 1) { previous = data; index++; continue; }
      const found = problem(data, rule, matcher);
      if (found) {
        size += found.item.message.length + found.file.length;
        if (size > problemLimits.output) return results;
        results.push(found);
        if (results.length >= problemLimits.items) return results;
      }
      if (!pattern.loop) { index = 0; previous = {}; }
    }
  }
  return results;
}

if (parentPort) parentPort.postMessage(parse(workerData));
