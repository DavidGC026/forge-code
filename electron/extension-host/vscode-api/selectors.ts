import type { DocumentFilter } from '../../extensions/domain/providers';
import { documentMatcher } from '../../extensions/domain/document-matcher';
import { RelativePattern } from './workspace-files';
import { resourcePath } from './resource-uri';
import type { TextDocument } from './text-document';

type Filter = string | (Omit<DocumentFilter, 'pattern'> & { pattern?: string | RelativePattern });
export type Selector = Filter | readonly Filter[];

function parseFilter(item: Filter): DocumentFilter {
  if (typeof item === 'string') return { language: item };
  const { language, scheme, pattern, notebookType } = item;
  return {
    language, scheme, notebookType,
    pattern: !pattern ? undefined : typeof pattern === 'string' ? { pattern }
      : { pattern: pattern.pattern, base: resourcePath(pattern.baseUri) },
  };
}

export function normalizeSelector(selector: Selector) {
  const items = Array.isArray(selector) ? selector as Filter[] : [selector as Filter];
  if (!items.length || items.length > 128) throw new TypeError('Selector de documentos inválido.');
  return items.map(parseFilter);
}

export function compileSelector(filters: DocumentFilter[]) {
  const score = documentMatcher(filters);
  return (doc: Pick<TextDocument, 'uri' | 'languageId'>) =>
    score({ languageId: doc.languageId, uri: doc.uri, resource: resourcePath(doc.uri) });
}

export function match(selector: Selector, doc: Pick<TextDocument, 'uri' | 'languageId'>) {
  if (!selector || !doc?.uri) return 0;
  try { return compileSelector(normalizeSelector(selector))(doc); }
  catch { return 0; }
}
