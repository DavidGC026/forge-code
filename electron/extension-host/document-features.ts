import { safeWebLink, validColor, type Hint, type Link, type Presentation } from '../extensions/domain/document-features';
import type { HostProviderQuery, ProviderOutput } from '../extensions/domain/providers';
import type { CompletionItem } from './vscode-api/language-types';
import { serializeProviderOutput } from './vscode-api/language-output';
import type { TextDocument } from './vscode-api/text-document';
import { Color, type ColorInformation, type ColorPresentation, type DocumentLink, type InlayHint } from './vscode-api/action-types';
import { Position, Range, type CancellationToken } from './vscode-api/primitives';
import { edits, markdown, text } from './vscode-api/provider-text';
import { span } from './vscode-api/spans';
import { resourcePath } from './vscode-api/resource-uri';
import type { LinkedEditingRanges } from './vscode-api/symbol-types';

type Entry = {
  id: number; document: TextDocument; version: number; kind: 'links' | 'inlays' | 'completion';
  item: DocumentLink | InlayHint | CompletionItem;
};
type Kind = 'colors' | 'links' | 'inlays' | 'linked';
const tooltip = (value: unknown) => markdown(value)?.slice(0, 4096);

function link(item: DocumentLink, handle?: number): Link | undefined {
  const range = span(item?.range);
  const target = item?.target;
  if (!range) return;
  const title = text(item.tooltip, 1024);
  if (!target) return handle ? { range, handle, uri: '', tooltip: title } : undefined;
  if (target.scheme === 'https') {
    const url = target.toString();
    return safeWebLink(url) ? { uri: new URL(url).href, range, tooltip: title } : undefined;
  }
  if (target.scheme !== 'file' && target.scheme !== 'ssh') return;
  const anchor = /^L?([1-9]\d{0,7})(?:[:,]([1-9]\d{0,7}))?$/.exec(target.fragment);
  const line = anchor ? Number(anchor[1]) - 1 : undefined;
  const ch = Number(anchor?.[2] ?? 1) - 1;
  return { range, uri: resourcePath(target), tooltip: title,
    selection: line === undefined ? undefined :
      { startLine: line, endLine: line, startCharacter: ch, endCharacter: ch } };
}

function hint(item: InlayHint, handle?: number): Hint | undefined {
  if (!item?.position) return;
  const { line, character } = item.position;
  const label = Array.isArray(item.label) ? item.label.slice(0, 64).flatMap(part =>
    typeof part?.value === 'string' ? [{ label: part.value.slice(0, 4096), tooltip: tooltip(part.tooltip) }] : [])
    : text(item.label, 4096);
  if (!label?.length) return;
  const changes = edits(item.textEdits);
  if (item.textEdits && (!changes || changes.length > 128)) return;
  return { label, position: { line, character }, tooltip: tooltip(item.tooltip),
    paddingLeft: item.paddingLeft === true, paddingRight: item.paddingRight === true,
    kind: item.kind, handle, edits: changes ?? undefined };
}

function presentations(raw: ColorPresentation[]) {
  const items: Presentation[] = [];
  for (const item of raw.slice(0, 128)) {
    const label = text(item?.label, 4096);
    const edit = item?.textEdit && edits([item.textEdit])?.[0];
    const additional = item?.additionalTextEdits && edits(item.additionalTextEdits);
    if (!label || (item.textEdit && !edit) || additional === null || (additional && additional.length > 128)) continue;
    items.push({ label, edit, additional });
  }
  return items;
}

/** The original objects may hold extension-specific state. Resolve them
 * only on a click or hover, under the provider and revision that issued them. */
export class DocumentFeatures {
  private next = 1;
  private cache = new Map<number, Entry>();

  release(test: (entry: Entry) => boolean) {
    for (const [handle, entry] of this.cache) if (test(entry)) this.cache.delete(handle);
  }

  private keep(entry: Entry) {
    if (this.cache.size >= 8192) this.cache.delete(this.cache.keys().next().value!);
    const handle = this.next++;
    this.cache.set(handle, entry);
    return handle;
  }

  completion(query: HostProviderQuery, document: TextDocument, data: unknown) {
    const { id, version } = query;
    return serializeProviderOutput('completion', data, query.uri, item =>
      this.keep({ id, document, version, item, kind: 'completion' }));
  }

  async resolveCompletion(provider: Record<string, unknown>, query: HostProviderQuery,
    doc: TextDocument, token: CancellationToken): Promise<ProviderOutput | null> {
    const handle = query.input.resolve;
    const entry = handle && this.cache.get(handle);
    if (!entry || entry.kind !== 'completion' || entry.document !== doc || entry.id !== query.id ||
        entry.version !== query.version || typeof provider.resolveCompletionItem !== 'function') return null;
    const item = await provider.resolveCompletionItem(entry.item, token);
    if (token.isCancellationRequested || doc.isClosed || doc.version !== entry.version ||
        this.cache.get(handle!) !== entry) return null;
    return serializeProviderOutput('completion', [item ?? entry.item], query.uri);
  }

  async provide(kind: Kind, provider: Record<string, unknown>, query: HostProviderQuery,
    doc: TextDocument, token: CancellationToken): Promise<ProviderOutput | null> {
    const { id, version, input } = query;
    const raw = input.range;
    const range = raw && new Range(raw.startLine, raw.startCharacter, raw.endLine, raw.endCharacter);
    const stale = () => token.isCancellationRequested || doc.isClosed || doc.version !== version;
    if (kind === 'linked') {
      const at = input.position;
      if (!at || typeof provider.provideLinkedEditingRanges !== 'function') return null;
      const value = await provider.provideLinkedEditingRanges(doc, new Position(at.line, at.character), token) as
        LinkedEditingRanges | undefined;
      if (!value || !Array.isArray(value.ranges) || value.ranges.length > 256 || stale()) return null;
      return { kind, value: value.ranges.flatMap(r => span(r) ?? []) };
    }
    if (kind === 'colors') {
      if (input.color && range) {
        if (typeof provider.provideColorPresentations !== 'function') return null;
        const { red, green, blue, alpha } = input.color;
        const values = await provider.provideColorPresentations(new Color(red, green, blue, alpha), {
          document: doc, range,
        }, token);
        return Array.isArray(values) && !stale()
          ? { kind, value: { phase: 'presentations', items: presentations(values) } } : null;
      }
      if (typeof provider.provideDocumentColors !== 'function') return null;
      const values = await provider.provideDocumentColors(doc, token) as ColorInformation[];
      if (!Array.isArray(values) || stale()) return null;
      const items = values.slice(0, 2000).flatMap(value => {
        const range = span(value?.range);
        if (!range || !validColor(value.color)) return [];
        const { red, green, blue, alpha } = value.color;
        return [{ range, color: { red, green, blue, alpha } }];
      });
      return { kind, value: { phase: 'list', items } };
    }

    const resolve = kind === 'links' ? provider.resolveDocumentLink : provider.resolveInlayHint;
    if (input.resolve !== undefined) {
      const entry = this.cache.get(input.resolve);
      if (!entry || entry.document !== doc || entry.version !== version || entry.kind !== kind ||
          entry.id !== id || typeof resolve !== 'function') return null;
      const item = await resolve.call(provider, entry.item, token) ?? entry.item;
      if (stale() || this.cache.get(input.resolve) !== entry) return null;
      if (kind === 'links') {
        const value = link(item);
        return value ? { kind, value: [value] } : null;
      }
      const value = hint(item);
      return value ? { kind, value: [value] } : null;
    }
    const fn = kind === 'links' ? provider.provideDocumentLinks : provider.provideInlayHints;
    if (typeof fn !== 'function') return null;
    const items = await fn.apply(provider, kind === 'links' ? [doc, token] : [doc, range, token]);
    if (!Array.isArray(items) || stale()) return null;
    const handle = (item: Entry['item']) => typeof resolve === 'function'
      ? this.keep({ id, document: doc, version, item, kind }) : undefined;
    return kind === 'links'
      ? { kind, value: items.slice(0, 2000).flatMap(item => link(item, item?.target ? undefined : handle(item)) ?? []) }
      : { kind, value: items.slice(0, 2000).flatMap(item => hint(item, handle(item)) ?? []) };
  }
}
