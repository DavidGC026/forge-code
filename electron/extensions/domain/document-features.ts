import { validSpan, type Span } from './diagnostics';
import type { Target } from './navigation';
import { isTextEditPayload, type TextEditPayload } from './text-edits';

export type RGBA = { red: number; green: number; blue: number; alpha: number };
export type ColorInfo = { range: Span; color: RGBA };
export type Presentation = { label: string; edit?: TextEditPayload; additional?: TextEditPayload[] };
export type Link = Target & { tooltip?: string; handle?: number };
export type HintPart = { label: string; tooltip?: string };
export type Hint = {
  position: { line: number; character: number };
  label: string | HintPart[];
  tooltip?: string;
  kind?: number;
  paddingLeft: boolean;
  paddingRight: boolean;
  edits?: TextEditPayload[];
  handle?: number;
};

export type DocumentOutputs = {
  links: Link[];
  colors: { phase: 'list'; items: ColorInfo[] } | { phase: 'presentations'; items: Presentation[] };
  inlays: Hint[];
  linked: Span[];
};

export function validColor(color: RGBA) {
  return !!color && [color.red, color.green, color.blue, color.alpha]
    .every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

export function safeWebLink(target: string) {
  if (typeof target !== 'string' || !/^https:\/\/[^/\\]/i.test(target) || target.length > 8192 || /[\x00-\x20\\]/.test(target) || /^https:\/\/[^/?#]*@/i.test(target)) return false;
  try {
    const url = new URL(target);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}

const string = (value: unknown) => typeof value === 'string' && value.length <= 4096;
const tooltip = (value?: string) => value === undefined || string(value);
const edit = (value: unknown) => isTextEditPayload(value) && validSpan(value);
const edits = (items?: TextEditPayload[]) => items === undefined ||
  (Array.isArray(items) && items.length <= 128 && items.every(edit));
export const ticket = (id?: number) => Number.isSafeInteger(id) && (id ?? 0) > 0;

export function validColors(data: DocumentOutputs['colors']) {
  if (!data || !Array.isArray(data.items)) return false;
  if (data.phase === 'list') return data.items.length <= 2000 &&
    data.items.every(item => item && validSpan(item.range) && validColor(item.color));
  return data.phase === 'presentations' && data.items.length <= 128 && data.items.every(item =>
    item && string(item.label) && (!item.edit || edit(item.edit)) && edits(item.additional));
}

export function validHint(hint: Hint) {
  if (!hint?.position || ![hint.position.line, hint.position.character]
      .every(n => Number.isSafeInteger(n) && n >= 0 && n < 0x7fffffff) ||
      (hint.handle !== undefined && !ticket(hint.handle)) ||
      (hint.kind !== undefined && ![1, 2].includes(hint.kind)) ||
      typeof hint.paddingLeft !== 'boolean' || typeof hint.paddingRight !== 'boolean' ||
      !tooltip(hint.tooltip) || !edits(hint.edits)) return false;
  if (typeof hint.label === 'string') return !!hint.label && string(hint.label);
  return Array.isArray(hint.label) && hint.label.length > 0 && hint.label.length <= 64 &&
    hint.label.every(p => p && string(p.label) && tooltip(p.tooltip));
}
