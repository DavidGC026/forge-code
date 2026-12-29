import type { IDisposable } from 'monaco-editor';
import { semanticMapping, type SemanticPalette } from '../themePalette';
import { toSpan, type ProviderBinding } from './binding';

/** The host checks incremental replies against its previous snapshot.
 * Monaco receives a fresh, validated typed array for this exact revision. */
export function semantics(binding: ProviderBinding, palette: SemanticPalette): IDisposable | undefined {
  const { entry, monaco, selector } = binding;
  const legend = entry.legend;
  if (!legend || !palette.enabled) return;
  const mapping = semanticMapping(legend, palette);
  const getLegend = () => mapping.legend;
  if (entry.kind === 'semanticRange') {
    return monaco.languages.registerDocumentRangeSemanticTokensProvider(selector, {
      getLegend,
      provideDocumentRangeSemanticTokens: async (model, range, token) => {
        const value = await binding.request('semanticRange', model, token, { range: toSpan(range) });
        return value && { data: mapping.convert(value.data, model.getLanguageId()) };
      },
    });
  }
  if (entry.kind === 'semantic') {
    return monaco.languages.registerDocumentSemanticTokensProvider(selector, {
      getLegend,
      provideDocumentSemanticTokens: async (model, previous, token) => {
        const value = await binding.request('semantic', model, token, { previous: previous ?? undefined });
        return value && { resultId: value.resultId, data: mapping.convert(value.data, model.getLanguageId()) };
      },
      // The host retains at most one snapshot per provider and document.
      // Replacement, close, refresh and provider disposal retire it.
      releaseDocumentSemanticTokens() {},
    });
  }
}
