export interface LanguageBlock {
  ids: string[];
  defaultLanguageValue?: unknown;
  globalLanguageValue?: unknown;
  workspaceLanguageValue?: unknown;
}
type Values = Record<string, unknown>;
const object = (value: unknown): value is Values => !!value && typeof value === 'object' && !Array.isArray(value);
const safe = (key: string) => !['__proto__', 'prototype', 'constructor'].includes(key);

export function validLanguageId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][\w.+#-]{0,95}$/.test(value) && safe(value);
}

export function languageIds(selector: string): string[] {
  if (!selector.startsWith('[') || !selector.endsWith(']') || selector.length > 1024) return [];
  const ids = selector.slice(1, -1).split('][');
  return ids.length <= 16 && ids.every(validLanguageId) ? [...new Set(ids)] : [];
}

/** Object properties accumulate. Arrays and scalar values replace the
 * previous value, including false, zero and explicit null. */
function merge(before: unknown, value: unknown, depth = 0): unknown {
  if (value === undefined) return before;
  if (!object(value) || depth >= 32) return value;
  const next: Values = object(before) ? { ...before } : {};
  for (const key of Object.keys(value)) {
    if (safe(key)) next[key] = merge(next[key], value[key], depth + 1);
  }
  return next;
}

export function resolveLanguage(blocks: readonly LanguageBlock[], language: string, base: unknown) {
  const details: Omit<LanguageBlock, 'ids'> = {};
  let value = base;
  // A single-language selector is more specific than a combined selector.
  const matches = blocks.filter(block => block.ids.includes(language)).sort((a, b) =>
    Number(a.ids.length === 1) - Number(b.ids.length === 1));
  for (const block of matches) {
    for (const key of ['defaultLanguageValue', 'globalLanguageValue', 'workspaceLanguageValue'] as const) {
      if (block[key] === undefined) continue;
      details[key] = merge(details[key], block[key]);
      value = merge(value, block[key]);
    }
  }
  return { value, details };
}
