import { MAX_SEMANTIC_ITEMS, validSemanticData, type TokenLegend } from '../extensions/domain/semantic-tokens';
import type { HostProviderQuery, ProviderOutput } from '../extensions/domain/providers';
import type { TextDocument } from './vscode-api/text-document';
import { Range, type CancellationToken } from './vscode-api/primitives';
import type { SemanticTokens, SemanticTokensEdit, SemanticTokensEdits } from './vscode-api/semantic-types';

type Snapshot = { provider: number; doc: TextDocument; privateId: string; data: Uint32Array };

/** Each offset refers to the previous packed array, in units of integers,
 * not tokens. Copy once so disjoint edits remain linear in the result size. */
export function applyTokenEdits(previous: Uint32Array, changes: SemanticTokensEdit[]) {
  if (!Array.isArray(changes) || changes.length > 10_000) return;
  const limit = MAX_SEMANTIC_ITEMS * 5;
  let size = previous.length, end = 0;
  if (size > limit) return;
  const ordered = [...changes].sort((a, b) => a?.start - b?.start);
  for (const change of ordered) {
    if (!change || !Number.isSafeInteger(change.start) || !Number.isSafeInteger(change.deleteCount) ||
        change.start < end || change.deleteCount < 0 ||
        (change.data !== undefined && !(change.data instanceof Uint32Array))) return;
    end = change.start + change.deleteCount;
    if (end > previous.length) return;
    size += (change.data?.length ?? 0) - change.deleteCount;
    if (size > 2 * limit) return;
  }
  if (size < 0 || size > limit || size % 5) return;
  const data = new Uint32Array(size);
  let source = 0, dest = 0;
  for (const change of ordered) {
    data.set(previous.subarray(source, change.start), dest);
    dest += change.start - source;
    source = change.start + change.deleteCount;
    if (change.data) {
      data.set(change.data, dest);
      dest += change.data.length;
    }
  }
  data.set(previous.subarray(source), dest);
  return data;
}

export class SemanticSession {
  private next = 1;
  private cache = new Map<string, Snapshot>();

  release(test: (value: Snapshot) => boolean) {
    for (const [id, snapshot] of this.cache) if (test(snapshot)) this.cache.delete(id);
  }

  async provide(kind: 'semantic' | 'semanticRange', provider: Record<string, unknown>, legend: TokenLegend,
    query: HostProviderQuery, doc: TextDocument, token: CancellationToken): Promise<ProviderOutput | null> {
    const { input, version, id } = query;
    const stale = () => token.isCancellationRequested || doc.isClosed || doc.version !== version;
    const valid = (data?: Uint32Array): data is Uint32Array =>
      data instanceof Uint32Array && validSemanticData(data, legend,
        line => line >= doc.lineCount ? -1 : doc.lineAt(line).text.length);
    if (kind === 'semanticRange') {
      const range = input.range;
      if (!range || typeof provider.provideDocumentRangeSemanticTokens !== 'function') return null;
      const out = await provider.provideDocumentRangeSemanticTokens(doc, new Range(
        range.startLine, range.startCharacter, range.endLine, range.endCharacter), token) as SemanticTokens;
      if (stale() || !valid(out?.data)) return null;
      return { kind, value: { data: Array.from(out.data) } };
    }
    let data: Uint32Array | undefined;
    let privateId: string | undefined;
    const previous = input.previous && this.cache.get(input.previous);
    if (previous && previous.provider === id && previous.doc === doc &&
        typeof provider.provideDocumentSemanticTokensEdits === 'function') {
      const delta = await provider.provideDocumentSemanticTokensEdits(doc, previous.privateId, token) as
        SemanticTokensEdits | SemanticTokens | undefined;
      if (stale()) return null;
      if (delta) {
        data = 'edits' in delta ? applyTokenEdits(previous.data, delta.edits) : delta.data;
        privateId = delta.resultId;
      }
    }
    if (!valid(data)) {
      if (typeof provider.provideDocumentSemanticTokens !== 'function') return null;
      const out = await provider.provideDocumentSemanticTokens(doc, token) as SemanticTokens | undefined;
      if (stale() || !out || !valid(out.data)) return null;
      data = out.data;
      privateId = out.resultId;
    }
    this.release(item => item.provider === id && item.doc === doc);
    let resultId: string | undefined;
    if (typeof privateId === 'string' && privateId.length <= 2048 &&
        typeof provider.provideDocumentSemanticTokensEdits === 'function') {
      if (this.cache.size >= 16) this.cache.delete(this.cache.keys().next().value!);
      resultId = String(this.next++);
      this.cache.set(resultId, { provider: id, doc, data: new Uint32Array(data), privateId });
    }
    return { kind, value: { data: Array.from(data), resultId } };
  }
}
