export type JsonValidation = { fileMatch: string[]; url: string };
export type JsonBinding = { fileMatch: string[]; uri: string };
export type JsonResource = { uri: string; schema: Record<string, unknown> };

function pattern(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && !!value.replace(/^!/, '').trim() &&
    !/[\\\0-\x1f\x7f]/.test(value) && !value.replace(/^!/, '').split('/').includes('..') &&
    value.split('*').length <= 9 && value.split('?').length <= 9;
}

export function readJsonValidation(input: unknown) {
  const result: JsonValidation[] = [];
  if (!Array.isArray(input)) return result;
  for (const entry of input.slice(0, 64)) {
    if (typeof entry?.url !== 'string' || !entry.url || entry.url.length > 512 ||
        /[\\\0-\x1f\x7f]/.test(entry.url)) continue;
    const files: unknown[] = Array.isArray(entry.fileMatch) ? entry.fileMatch : [entry.fileMatch];
    // Never drop just an exclusion: that would widen the schema's scope.
    if (files.length > 32 || !files.every(pattern) || !files.some(file => !file.startsWith('!'))) continue;
    result.push({ url: entry.url, fileMatch: [...new Set(files)] });
  }
  return result;
}
