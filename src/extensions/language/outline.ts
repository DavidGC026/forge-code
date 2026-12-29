import type { OutlineNode } from '../../../electron/extensions/domain/navigation';
import type { OutlineSymbol } from '../../lsp/client';

export type VisibleSymbol = OutlineSymbol & { selectionEndLine?: number; selectionEndColumn?: number };

export function combineSymbols(native: OutlineSymbol[], batches: OutlineNode[][]): VisibleSymbol[] {
  const result: VisibleSymbol[] = [];
  const seen = new Set<string>();
  const add = (item: VisibleSymbol) => {
    const key = JSON.stringify([item.name, item.startLine, item.startColumn]);
    if (seen.has(key) || result.length >= 3000) return;
    seen.add(key);
    result.push(item);
  };
  const visit = (nodes: OutlineNode[], depth: number) => {
    for (const n of nodes) {
      const { selection } = n;
      add({
        name: n.name, kind: n.kind + 1, depth,
        startLine: selection.startLine + 1, startColumn: selection.startCharacter + 1, endLine: n.range.endLine + 1,
        selectionEndLine: selection.endLine + 1, selectionEndColumn: selection.endCharacter + 1,
      });
      if (n.children) visit(n.children, depth + 1);
    }
  };
  for (const batch of batches) visit(batch, 0);
  native.forEach(add);
  return result.sort((a, b) => a.startLine - b.startLine || a.startColumn - b.startColumn || a.depth - b.depth);
}

/** Publish each source immediately, keeping registration order for ties. */
export async function streamSymbols(signal: AbortSignal, lsp: Promise<OutlineSymbol[]>,
  requests: Promise<OutlineNode[]>[], publish: (result: VisibleSymbol[]) => void) {
  let native: OutlineSymbol[] = [];
  const groups: OutlineNode[][] = requests.map(() => []);
  const update = () => {
    if (!signal.aborted) publish(combineSymbols(native, groups));
  };
  await Promise.all([
    lsp.then(result => { native = result; update(); }, () => undefined),
    ...requests.map((request, index) => request.then(result => {
      if (result.length) { groups[index] = result; update(); }
    }, () => undefined)),
  ]);
}
