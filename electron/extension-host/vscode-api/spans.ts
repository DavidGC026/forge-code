import { validSpan, type Span } from '../../extensions/domain/diagnostics';
import type { Range } from './primitives';

export function span(range?: Range): Span | undefined {
  if (!range?.start || !range.end) return;
  const value = { startLine: range.start.line, startCharacter: range.start.character,
    endLine: range.end.line, endCharacter: range.end.character };
  return validSpan(value) ? value : undefined;
}
