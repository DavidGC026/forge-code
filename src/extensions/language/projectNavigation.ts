import type { ProjectKind, ProjectSymbol, Relation } from '../../../electron/extensions/domain/project-symbols';
import type { ProviderInput, ProvidersApi } from '../../../electron/extensions/domain/providers';
import type { ElectronAPI } from '../../types';
import { nextTicket } from './tickets.ts';

type Anchor = { uri: string; version: number };
type Source = Anchor & { key: number; kind: ProjectKind; owner: string };
export type SymbolRow = { source: Source; item: ProjectSymbol };

async function fetchRows(api: ProvidersApi, source: Source, input: ProviderInput, signal: AbortSignal) {
  if (signal.aborted) return [];
  const requestId = nextTicket();
  const cancel = () => api.cancel(requestId);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const { key, uri, version } = source;
    const result = await api.provide({ key, uri, version, requestId, input });
    if (signal.aborted || result?.kind !== source.kind) return [];
    return result.value.map(item => ({ source, item }));
  } catch { return []; }
  finally { signal.removeEventListener('abort', cancel); }
}

function score(name: string, query: string) {
  if (!query) return 1;
  const text = name.toLowerCase();
  if (text === query) return 100;
  if (text.startsWith(query)) return 80;
  if (text.includes(query)) return 60;
  let i = 0;
  for (const char of text) if (char === query[i] && ++i === query.length) return 20;
  return 0;
}

export function rankSymbols(rows: SymbolRow[], search: string) {
  const query = search.trim().toLowerCase();
  const unique = new Set<string>();
  return rows.map(row => ({ row, rank: score(row.item.name, query) }))
    .filter(({ rank, row: { item } }) => {
      if (!rank) return false;
      const start = item.selection ?? item.range;
      const id = JSON.stringify([item.uri, item.name, start.startLine, start.startCharacter]);
      if (unique.has(id)) return false;
      unique.add(id);
      return true;
    })
    .sort((a, b) => b.rank - a.rank || a.row.item.name.localeCompare(b.row.item.name))
    .slice(0, 250).map(entry => entry.row);
}

export async function findSymbols(api: ElectronAPI, kind: ProjectKind, anchor: Anchor, input: ProviderInput,
  signal: AbortSignal, update: (rows: SymbolRow[]) => void) {
  const providers = api.ext.providers;
  const batches: SymbolRow[][] = [];
  const collect = (rows: SymbolRow[]) => {
    if (signal.aborted) return;
    batches.push(rows);
    if (kind === 'workspaceSymbols') update(rankSymbols(batches.flat(), input.search ?? ''));
  };
  const fromExtensions = async () => {
    const snapshot = await providers.snapshot();
    const sources = snapshot.providers.filter(p => p.kind === kind).slice(0, 32);
    if (signal.aborted) return;
    await Promise.all(sources.map(({ key, owner }) =>
      fetchRows(providers, { ...anchor, key, owner, kind }, input, signal).then(collect)));
  };
  const builtin = async () => {
    if (kind !== 'workspaceSymbols') return;
    const data = await api.lsp.request('workspace/symbol', { query: input.search });
    if (!Array.isArray(data) || signal.aborted) return;
    const source = { ...anchor, key: 0, kind, owner: 'TypeScript / JavaScript' };
    collect((data as ProjectSymbol[]).map(item => ({ source, item })));
  };
  await Promise.allSettled([fromExtensions(), builtin()]);
  if (!signal.aborted && kind !== 'workspaceSymbols') update(batches.flat().slice(0, 500));
}

export function expandSymbol(api: ProvidersApi, row: SymbolRow, relation: Relation, signal: AbortSignal) {
  return fetchRows(api, row.source, { resolve: row.item.handle, relation }, signal);
}

export async function resolveSymbol(api: ElectronAPI, row: SymbolRow, signal: AbortSignal) {
  const { source } = row;
  let { item } = row;
  if (source.kind === 'workspaceSymbols' && item.handle !== undefined) {
    const [resolved] = await fetchRows(api.ext.providers, source, { resolve: item.handle }, signal);
    if (!resolved) return null;
    item = resolved.item;
  }
  if (signal.aborted) return null;
  const { key, uri, version } = source;
  const path = key === 0
    ? await api.lsp.request('forge/revealSymbol', { target: item.uri })
    : await api.ext.providers.reveal({ key, uri, version, target: item.uri });
  if (signal.aborted || typeof path !== 'string' || !path) return null;
  const range = item.selection ?? item.range;
  return { path, options: { symbolName: item.selection ? undefined : item.name, line: range.startLine + 1, column: range.startCharacter + 1,
    endLine: range.endLine + 1, endColumn: range.endCharacter + 1 } };
}
