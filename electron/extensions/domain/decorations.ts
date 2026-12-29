import type { Span } from './diagnostics';

export type MarkColor = string | { id: string };
export type MarkStyle = {
  color?: MarkColor; backgroundColor?: MarkColor; borderColor?: MarkColor; outlineColor?: MarkColor;
  fontStyle?: string; fontWeight?: string; textDecoration?: string; opacity?: string;
  border?: string; borderWidth?: string; borderStyle?: string; borderRadius?: string;
  outline?: string; outlineStyle?: string; outlineWidth?: string;
};
export type Attachment = MarkStyle & { contentText?: string; margin?: string };
export type Attachments = { before?: Attachment; after?: Attachment };
export type MarkVariant = MarkStyle & Attachments & { overviewRulerColor?: MarkColor };
export type MarkOptions = MarkVariant & {
  isWholeLine?: boolean; rangeBehavior?: number; overviewRulerLane?: number;
  dark?: MarkVariant; light?: MarkVariant;
};
export type Mark = Span & { hover?: string[]; render?: Attachments & { dark?: Attachments; light?: Attachments } };
export type DecorationChange =
  | { op: 'set'; id: number; uri: string; version: number; options: MarkOptions; marks: Mark[] }
  | { op: 'dispose'; id: number };
export type MarkGroup = Extract<DecorationChange, { op: 'set' }> & { owner: string; stamp: number };
export type DecorationSnapshot = { revision: number; groups: MarkGroup[] };
export interface DecorationsApi {
  snapshot(): Promise<DecorationSnapshot>;
  onChange(fn: (value: DecorationSnapshot) => void): { dispose(): void };
}
export const MAX_MARKS = 4096;

function css(raw: unknown, pattern: RegExp) {
  return typeof raw === 'string' && raw.length <= 96 && pattern.test(raw) ? raw : undefined;
}
export function markColor(raw: unknown): MarkColor | undefined {
  if (raw && typeof raw === 'object') {
    const id = (raw as MarkColor & { id?: string }).id;
    if (typeof id === 'string' && /^[a-z][\w.-]{0,127}$/i.test(id)) return { id };
  }
  return css(raw, /^(?:#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})|[a-z]{1,32}|(?:rgb|hsl)a?\([\d.,% /+-]{3,72}\))$/i);
}

const line = /^(?:none|solid|dashed|dotted|double)$/;
const length = /^(?:0|[0-9](?:\.\d{1,2})?(?:px|em))$/;
const border = /^(?:none|[0-6]px (?:solid|dashed|dotted|double)(?: (?:#[a-f\d]{3,8}|[a-z]{1,24}))?)$/i;
function style(raw: MarkStyle): MarkStyle {
  const result: MarkStyle = {};
  for (const key of ['color', 'backgroundColor', 'borderColor', 'outlineColor'] as const) {
    const color = markColor(raw?.[key]);
    if (color) result[key] = color;
  }
  const rules = {
    border, borderWidth: length, borderStyle: line, borderRadius: length,
    outline: border, outlineStyle: line, outlineWidth: length,
    fontStyle: /^(?:normal|italic|oblique)$/, fontWeight: /^(?:[1-9]00|normal|bold|bolder|lighter)$/,
    textDecoration: /^(?:none|underline|overline|line-through)(?: (?:solid|dashed|wavy|dotted|double))?$/,
    opacity: /^(?:1(?:\.0+)?|0?(?:\.\d{1,3})|0)$/,
  };
  for (const key of Object.keys(rules) as (keyof typeof rules)[]) {
    const value = css(raw?.[key], rules[key]);
    if (value) result[key] = value;
  }
  return result;
}

function attachments(raw: Attachments): Attachments {
  const result: Attachments = {};
  for (const key of ['before', 'after'] as const) {
    const source = raw?.[key];
    if (!source || typeof source !== 'object') continue;
    const item: Attachment = style(source);
    if (typeof source.contentText === 'string') {
      item.contentText = source.contentText.slice(0, 256).replace(/[\r\n\t]/g, ' ');
    }
    const margin = css(source.margin, /^(?:0|[0-9](?:px|em))(?: (?:0|[0-9](?:px|em))){0,3}$/);
    if (margin) item.margin = margin;
    result[key] = item;
  }
  return result;
}

function variant(raw: MarkVariant): MarkVariant {
  const ruler = markColor(raw?.overviewRulerColor);
  return { ...style(raw), ...attachments(raw), ...(ruler && { overviewRulerColor: ruler }) };
}

export function markOptions(raw: MarkOptions): MarkOptions {
  return {
    ...variant(raw), isWholeLine: raw?.isWholeLine === true,
    rangeBehavior: [0, 1, 2, 3].includes(raw?.rangeBehavior!) ? raw.rangeBehavior : 0,
    overviewRulerLane: [1, 2, 4, 7].includes(raw?.overviewRulerLane!) ? raw.overviewRulerLane : 7,
    ...(raw?.dark && { dark: variant(raw.dark) }),
    ...(raw?.light && { light: variant(raw.light) }),
  };
}

export function renderOptions(raw: NonNullable<Mark['render']>) {
  return {
    ...attachments(raw),
    ...(raw?.dark && { dark: attachments(raw.dark) }),
    ...(raw?.light && { light: attachments(raw.light) }),
  };
}
