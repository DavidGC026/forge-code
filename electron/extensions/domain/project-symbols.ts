import { ticket } from './document-features';
import { validSpan, type Span } from './diagnostics';
import { validTarget, type Target } from './navigation';

export const projectKinds = ['workspaceSymbols', 'callHierarchy', 'typeHierarchy'] as const;
export type ProjectKind = typeof projectKinds[number];
export type Relation = 'incoming' | 'outgoing' | 'supertypes' | 'subtypes';
export type ProjectSymbol = Target & {
  name: string; detail: string; kind: number; deprecated?: boolean; handle?: number; fromRanges?: Span[];
};

export function validProjectSymbols(kind: ProjectKind, items: ProjectSymbol[]) {
  return Array.isArray(items) && items.length <= 1000 && items.every(item =>
    validTarget(item) && typeof item.name === 'string' && !!item.name && item.name.length <= 512 &&
    typeof item.detail === 'string' && item.detail.length <= 1024 &&
    Number.isInteger(item.kind) && item.kind >= 0 && item.kind <= 25 &&
    (item.deprecated === undefined || typeof item.deprecated === 'boolean') &&
    ((kind === 'workspaceSymbols' && item.handle === undefined) || ticket(item.handle)) &&
    (item.fromRanges === undefined || (kind === 'callHierarchy' && Array.isArray(item.fromRanges)
      && item.fromRanges.length <= 256 && item.fromRanges.every(validSpan))));
}
