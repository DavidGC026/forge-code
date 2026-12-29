import type { ProjectKind, ProjectSymbol } from '../extensions/domain/project-symbols';
import type { HostProviderQuery, ProviderOutput } from '../extensions/domain/providers';
import { Position, type CancellationToken, type Range } from './vscode-api/primitives';
import type { TextDocument } from './vscode-api/text-document';
import type { CallHierarchyItem, SymbolInformation } from './vscode-api/symbol-types';
import { resourcePath } from './vscode-api/resource-uri';
import { span } from './vscode-api/spans';

type Item = SymbolInformation | CallHierarchyItem;
type Held = { id: number; document?: TextDocument; version: number; item: Item };
const expand = {
  incoming: 'provideCallHierarchyIncomingCalls', outgoing: 'provideCallHierarchyOutgoingCalls',
  supertypes: 'provideTypeHierarchySupertypes', subtypes: 'provideTypeHierarchySubtypes',
};
const start = {
  callHierarchy: 'prepareCallHierarchy', typeHierarchy: 'prepareTypeHierarchy',
};
const origin = { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 0 };

// Extensions may attach opaque server data or keep identity-based caches. Only
// the original object in this process can be passed back to the provider.
export class ProjectSymbols {
  private held = new Map<number, Held>();
  private next = 1;

  release(test: (entry: Held) => boolean) {
    for (const [key, entry] of this.held) if (test(entry)) this.held.delete(key);
  }

  private keep(entry: Held) {
    if (this.held.size >= 4096) this.held.delete(this.held.keys().next().value!);
    const handle = this.next++;
    this.held.set(handle, entry);
    return handle;
  }

  async provide(kind: ProjectKind, provider: Record<string, unknown>, query: HostProviderQuery,
    document: TextDocument | undefined, token: CancellationToken): Promise<ProviderOutput | null> {
    const { id, version, input: { search, position, resolve, relation } } = query;
    const invoke = (method: string, ...args: unknown[]) => {
      const fn = provider[method];
      if (typeof fn === 'function') return fn.call(provider, ...args, token);
    };
    let result: unknown;
    if (resolve !== undefined) {
      const node = this.held.get(resolve);
      if (!node || node.id !== id || node.document !== document || node.version !== version) return null;
      if (kind === 'workspaceSymbols') result = await invoke('resolveWorkspaceSymbol', node.item) ?? node.item;
      else if (relation) result = await invoke(expand[relation], node.item);
      else return null;
    } else if (kind === 'workspaceSymbols') {
      result = await invoke('provideWorkspaceSymbols', search);
    } else if (document && position) {
      result = await invoke(start[kind], document, new Position(position.line, position.character));
    } else return null;

    if (token.isCancellationRequested || (document && (document.isClosed || document.version !== version))) return null;
    const items: ProjectSymbol[] = [];
    const workspace = kind === 'workspaceSymbols';
    const retain = !workspace || (!resolve && typeof provider.resolveWorkspaceSymbol === 'function');
    for (const raw of (Array.isArray(result) ? result : [result]).slice(0, 1000)) {
      const item: Item = relation === 'incoming' ? raw?.from : relation === 'outgoing' ? raw?.to : raw;
      if (!item || typeof item.name !== 'string' || !item.name || !Number.isInteger(item.kind) ||
          item.kind < 0 || item.kind > 25 || workspace !== ('location' in item)) continue;
      const target = 'location' in item ? item.location : item;
      if (!target?.uri || !['file', 'ssh'].includes(target.uri.scheme)) continue;
      const range = span(target.range) ?? (workspace && retain && !target.range ? origin : undefined);
      if (!range) continue;
      const detail = 'location' in item ? item.containerName : item.detail;
      const row: ProjectSymbol = {
        name: item.name.slice(0, 512), detail: typeof detail === 'string' ? detail.slice(0, 1024) : '',
        kind: item.kind, uri: resourcePath(target.uri), range,
        selection: 'selectionRange' in item ? span(item.selectionRange) : undefined,
        deprecated: Array.isArray(item.tags) && item.tags.includes(1),
      };
      if (kind === 'callHierarchy' && relation && Array.isArray(raw.fromRanges)) {
        row.fromRanges = (raw.fromRanges as Range[]).slice(0, 256).map(span).filter(r => r !== undefined);
      }
      if (retain) row.handle = this.keep({ item, id, document, version });
      items.push(row);
    }
    return { kind, value: items };
  }
}
