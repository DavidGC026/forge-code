import { validSpan, type Span } from './diagnostics';

export const locationKinds = ['definition', 'declaration', 'typeDefinition', 'implementation', 'references'] as const;
export type LocationKind = typeof locationKinds[number];
export type Target = { uri: string; range: Span; selection?: Span; origin?: Span };
export type OutlineNode = {
  name: string; detail: string; kind: number; range: Span; selection: Span; deprecated?: boolean;
  container?: string; children?: OutlineNode[];
};
export type NavigationOutputs = Record<LocationKind, Target[]> & {
  highlights: { range: Span; kind: number }[];
  symbols: OutlineNode[];
  folding: { start: number; end: number; kind?: number }[];
  selections: Span[][];
};
export type RevealQuery = { key: number; uri: string; version: number; target: string };

export function validTarget(t: Target) {
  return !!t && typeof t.uri === 'string' && t.uri.length > 0 && t.uri.length <= 8192 &&
    !/[\0\r\n]/.test(t.uri) && validSpan(t.range) && (!t.selection || validSpan(t.selection))
    && (!t.origin || validSpan(t.origin));
}

export function validSymbols(nodes: OutlineNode[]) {
  let budget = 2000;
  const valid = (items: OutlineNode[], depth: number): boolean =>
    depth <= 24 && Array.isArray(items) && items.every(item =>
      --budget >= 0 && item && typeof item.name === 'string' && typeof item.detail === 'string' &&
      Number.isInteger(item.kind) && item.kind >= 0 && item.kind <= 25 &&
      validSpan(item.range) && validSpan(item.selection) && (!item.children || valid(item.children, depth + 1)));
  return valid(nodes, 0);
}
