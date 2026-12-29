import type { NavigationOutputs, OutlineNode, Target } from '../../extensions/domain/navigation';
import type { ProviderOutput } from '../../extensions/domain/providers';
import type { Range, Uri } from './primitives';
import type { Location } from './diagnostics';
import type { DocumentHighlight, DocumentSymbol, FoldingRange, SelectionRange, SymbolInformation } from './symbol-types';
import { resourcePath } from './resource-uri';
import { span } from './spans';

type Link = { targetUri: Uri; targetRange: Range; originSelectionRange?: Range; targetSelectionRange?: Range };

function targets(input: (Location | Link)[]) {
  const results: Target[] = [];
  for (const item of input.slice(0, 2000)) {
    if (!item || typeof item !== 'object') continue;
    const link = 'targetUri' in item;
    const uri = link ? item.targetUri : item.uri;
    const range = span(link ? item.targetRange : item.range);
    if (!range || !uri || !['file', 'ssh'].includes(uri.scheme)) continue;
    results.push({ uri: resourcePath(uri), range,
      selection: link ? span(item.targetSelectionRange) : undefined,
      origin: link ? span(item.originSelectionRange) : undefined });
  }
  return results;
}

function symbols(input: (DocumentSymbol | SymbolInformation)[], uri?: string) {
  let budget = 2000;
  function visit(items: typeof input, depth: number): OutlineNode[] {
    const result: OutlineNode[] = [];
    if (!Array.isArray(items) || depth > 24) return result;
    for (const item of items) {
      if (--budget < 0) break;
      if (!item || typeof item.name !== 'string' || !item.name) continue;
      const flat = 'location' in item;
      if (flat && item.location?.uri && uri && resourcePath(item.location.uri) !== uri) continue;
      const range = span(flat ? item.location?.range : item.range);
      if (!range || !Number.isInteger(item.kind) || item.kind < 0 || item.kind > 25) continue;
      const children = !flat && item.children?.length && depth < 24 ? visit(item.children, depth + 1) : undefined;
      result.push({ name: item.name.slice(0, 512), kind: item.kind, range,
        selection: flat ? range : span(item.selectionRange) ?? range,
        detail: !flat && typeof item.detail === 'string' ? item.detail.slice(0, 1024) : '',
        container: flat && typeof item.containerName === 'string' ? item.containerName.slice(0, 512) : undefined,
        deprecated: Array.isArray(item.tags) && item.tags.includes(1), children });
    }
    return result;
  }
  return visit(input, 0);
}

function selectionChain(item: SelectionRange | undefined) {
  const ranges = [];
  for (let step = item; step && ranges.length < 64; step = step.parent) {
    const range = span(step.range);
    if (!range) break;
    ranges.push(range);
  }
  return ranges;
}

export function navigationOutput(kind: keyof NavigationOutputs, data: unknown, uri?: string): ProviderOutput | null {
  const items = Array.isArray(data) ? data : [data];
  switch (kind) {
    case 'definition':
    case 'declaration':
    case 'typeDefinition':
    case 'implementation':
    case 'references': return { kind, value: targets(items) };
    case 'symbols': return { kind, value: symbols(items, uri) };
    case 'highlights': return { kind, value: (items as DocumentHighlight[]).slice(0, 2000).flatMap(item => {
      const range = span(item?.range);
      return range ? [{ range, kind: item.kind ?? 0 }] : [];
    }) };
    case 'selections': return { kind, value: (items as SelectionRange[]).slice(0, 256).map(selectionChain) };
    case 'folding': return { kind, value: (items as FoldingRange[]).slice(0, 5000)
      .filter(i => i && Number.isInteger(i.start) && i.start >= 0 && Number.isInteger(i.end) && i.end > i.start)
      .map(({ start, end, kind }) => ({ start, end, kind: typeof kind === 'number' ? kind : undefined })) };
  }
}
