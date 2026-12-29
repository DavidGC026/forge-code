import type { IDisposable, IPosition, IRange, CancellationToken, editor, languages } from 'monaco-editor';
import type { LocationKind, OutlineNode } from '../../../electron/extensions/domain/navigation';
import type { OpenFilePathOptions } from '../../store/contract';
import { rangeOf, toPosition, type ProviderBinding } from './binding';

export type OpenTarget = (path: string, options?: OpenFilePathOptions) => Promise<boolean>;

function symbol(node: OutlineNode): languages.DocumentSymbol {
  return {
    name: node.name, detail: node.detail, kind: node.kind, tags: node.deprecated ? [1] : [],
    range: rangeOf(node.range), selectionRange: rangeOf(node.selection), containerName: node.container,
    children: node.children?.map(symbol),
  };
}

export function revealPosition(position?: IPosition | IRange): OpenFilePathOptions | undefined {
  if (!position) return;
  if ('startLineNumber' in position) return {
    line: position.startLineNumber, column: position.startColumn,
    endLine: position.endLineNumber, endColumn: position.endColumn,
  };
  return { line: position.lineNumber, column: position.column, endLine: position.lineNumber, endColumn: position.column };
}

function locations(binding: ProviderBinding, kind: LocationKind, open?: OpenTarget) {
  const { monaco, selector } = binding;
  const api = monaco.languages;
  const lookup = async (model: editor.ITextModel, p: IPosition, token: CancellationToken, includeDeclaration?: boolean) => {
    const items = await binding.request(kind, model, token, { position: toPosition(p), includeDeclaration });
    return items?.map(target => ({
      uri: binding.resource(target.uri), range: rangeOf(target.range),
      targetSelectionRange: target.selection && rangeOf(target.selection),
      originSelectionRange: target.origin && rangeOf(target.origin),
    }));
  };
  const register = () => {
    switch (kind) {
      case 'definition': return api.registerDefinitionProvider(selector, { provideDefinition: lookup });
      case 'declaration': return api.registerDeclarationProvider(selector, { provideDeclaration: lookup });
      case 'typeDefinition': return api.registerTypeDefinitionProvider(selector, { provideTypeDefinition: lookup });
      case 'implementation': return api.registerImplementationProvider(selector, { provideImplementation: lookup });
      case 'references': return api.registerReferenceProvider(selector, {
        provideReferences: (model, p, context, token) => lookup(model, p, token, context.includeDeclaration),
      });
    }
  };
  const provider = register();
  const opener = monaco.editor.registerEditorOpener({
    openCodeEditor: async (source, resource, selection) => {
      const model = source.getModel();
      if (!open || !model || model.uri.toString() === resource.toString()) return false;
      const target = await binding.resolve(model.uri, resource);
      if (!target || source.getModel() !== model || model.isDisposed()) return false;
      const position = revealPosition(selection);
      const match = target.ranges.find(span => span.startLine + 1 === position?.line &&
        span.startCharacter + 1 === position?.column);
      return open(target.path, match && match.startLine === match.endLine
        ? revealPosition(rangeOf(match)) : position);
    },
  });
  return { dispose() { provider.dispose(); opener.dispose(); } };
}

export function navigation(binding: ProviderBinding, open?: OpenTarget): IDisposable | undefined {
  const { monaco, selector, entry } = binding;
  const api = monaco.languages;
  switch (entry.kind) {
    case 'definition':
    case 'declaration':
    case 'typeDefinition':
    case 'implementation':
    case 'references': return locations(binding, entry.kind, open);
    case 'highlights':
      return api.registerDocumentHighlightProvider(selector, {
        provideDocumentHighlights: async (model, p, token) =>
          (await binding.request('highlights', model, token, { position: toPosition(p) }))
            ?.map(item => ({ kind: item.kind, range: rangeOf(item.range) })),
      });
    case 'symbols':
      return api.registerDocumentSymbolProvider(selector, {
        displayName: entry.owner,
        provideDocumentSymbols: async (model, token) =>
          (await binding.request('symbols', model, token, {}))?.map(symbol),
      });
    case 'folding':
      return api.registerFoldingRangeProvider(selector, {
        provideFoldingRanges: async (model, _context, token) => {
          const kinds = [undefined, api.FoldingRangeKind.Comment, api.FoldingRangeKind.Imports, api.FoldingRangeKind.Region];
          return (await binding.request('folding', model, token, {}))?.map(item => ({
            start: item.start + 1, end: item.end + 1, kind: kinds[item.kind ?? 0],
          }));
        },
      });
    case 'selections':
      return api.registerSelectionRangeProvider(selector, {
        provideSelectionRanges: async (model, positions, token) => {
          const result = await binding.request('selections', model, token, { positions: positions.map(toPosition) });
          if (!result || result.length !== positions.length) return null;
          return result.map(chain => chain.map(range => ({ range: rangeOf(range) })));
        },
      });
  }
}
