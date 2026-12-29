import { validSpan, type Span } from './diagnostics';
import { ticket } from './document-features';
import { isTextEditPayload, type TextEditPayload } from './text-edits';

export type PasteSupport = { prepare: boolean; provide: boolean; kinds: string[] };
export type PasteInput = { phase: 'copy' | 'paste'; ranges: Span[]; text: string; empty?: boolean; copyId?: string };
export type PasteChoice = { text: string; snippet?: boolean; title: string; kind: string; yieldTo?: string[];
  additional?: TextEditPayload[]; handle?: number };

const kinds = (value: string[]) => Array.isArray(value) && value.length <= 32 &&
  value.every(s => typeof s === 'string' && s.length <= 256);

export function validPasteSupport(value?: PasteSupport): value is PasteSupport {
  return !!value && typeof value.prepare === 'boolean' && typeof value.provide === 'boolean'
    && (value.prepare || value.provide) && kinds(value.kinds);
}

export function validPasteInput(input?: PasteInput) {
  return !!input && (input.phase === 'copy' || input.phase === 'paste') &&
    typeof input.text === 'string' && input.text.length > 0 && input.text.length <= 512 * 1024 &&
    Array.isArray(input.ranges) && input.ranges.length > 0 && input.ranges.length <= 100 &&
    input.ranges.every(validSpan) && (input.empty === undefined || typeof input.empty === 'boolean') &&
    (input.copyId === undefined || (typeof input.copyId === 'string' && /^[a-z0-9-]{1,80}$/i.test(input.copyId)));
}

export function validPasteChoices(choices: PasteChoice[]) {
  return Array.isArray(choices) && choices.length <= 32 && choices.every(item =>
    item && typeof item.title === 'string' && item.title.length <= 256 && typeof item.kind === 'string' &&
    item.kind.length <= 256 && typeof item.text === 'string' && item.text.length <= 1024 * 1024 &&
    (item.snippet === undefined || typeof item.snippet === 'boolean') &&
    (item.yieldTo === undefined || kinds(item.yieldTo)) && (item.handle === undefined || ticket(item.handle)) &&
    (item.additional === undefined || (Array.isArray(item.additional) && item.additional.length <= 128 &&
      item.additional.every(edit => isTextEditPayload(edit) && validSpan(edit)))));
}
