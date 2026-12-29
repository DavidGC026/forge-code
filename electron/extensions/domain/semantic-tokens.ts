export type TokenLegend = { tokenTypes: string[]; tokenModifiers: string[] };
export type SemanticResult = { data: number[]; resultId?: string };
export const MAX_SEMANTIC_ITEMS = 100_000;
const validNames = (list: string[], limit: number) => Array.isArray(list) && list.length <= limit &&
  list.every(name => typeof name === 'string' && /^[a-zA-Z_][\w.-]{0,127}$/.test(name)) &&
  new Set(list).size === list.length;

export function validLegend(value?: TokenLegend): value is TokenLegend {
  return !!value && validNames(value.tokenTypes, 1024) && value.tokenTypes.length > 0 &&
    validNames(value.tokenModifiers, 32);
}

export function validSemanticData(data: ArrayLike<number>, legend?: TokenLegend,
  lineLength?: (line: number) => number) {
  if (!data || data.length % 5 || data.length > MAX_SEMANTIC_ITEMS * 5) return false;
  let line = 0, start = 0, end = 0, width = -1;
  for (let i = 0; i < data.length; i += 5) {
    for (let j = i; j < i + 5; j++) {
      if (!Number.isInteger(data[j]) || data[j] < 0 || data[j] > 0xffffffff) return false;
    }
    const deltaLine = data[i], deltaChar = data[i + 1], length = data[i + 2];
    line += deltaLine;
    if (line >= 0x7fffffff || length === 0) return false;
    if (deltaLine) { start = 0; end = 0; }
    if (lineLength && (!i || deltaLine)) width = lineLength(line);
    start += deltaChar;
    if (start < end) return false;
    end = start + length;
    if (end >= 0x7fffffff || (lineLength && end > width)) return false;
    if (legend && (data[i + 3] >= legend.tokenTypes.length ||
        data[i + 4] >= 2 ** legend.tokenModifiers.length)) return false;
  }
  return true;
}

export function validSemanticResult(value: SemanticResult, legend?: TokenLegend) {
  return !!value && Array.isArray(value.data) && validSemanticData(value.data, legend) &&
    (value.resultId === undefined || (typeof value.resultId === 'string' && /^\d{1,16}$/.test(value.resultId)));
}

export interface SemanticScope {
  language?: string;
  scopes: Record<string, string[]>;
}

export function readSemanticScopes(raw: unknown): SemanticScope[] {
  if (!Array.isArray(raw)) return [];
  let budget = 512;
  const result: SemanticScope[] = [];
  for (const item of raw.slice(0, 128)) {
    if (!item?.scopes || typeof item.scopes !== 'object' || Array.isArray(item.scopes) ||
        (item.language !== undefined && (typeof item.language !== 'string' || !item.language || item.language.length > 128))) continue;
    const scopes: Record<string, string[]> = Object.create(null);
    for (const [key, value] of Object.entries(item.scopes)) {
      if (budget <= 0) break;
      if (!Array.isArray(value) || !/^(?:\*|[a-zA-Z_][\w-]*)(?:\.[\w-]+)*$/.test(key) ||
          key.length > 256 || key === '__proto__') continue;
      const names = value.filter((v): v is string =>
        typeof v === 'string' && /^[a-zA-Z_][\w.-]{0,255}$/.test(v)).slice(0, 8);
      if (!names.length) continue;
      scopes[key] = names;
      budget--;
    }
    if (Object.keys(scopes).length) result.push({ ...(item.language && { language: item.language }), scopes });
  }
  return result;
}
