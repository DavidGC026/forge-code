import type { IDisposable, languages } from 'monaco-editor';
import type { Hint } from '../../../electron/extensions/domain/document-features';
import { rangeOf, toPosition, toSpan, markdown, textEdit, type ProviderBinding } from './binding';
import { documentLinks } from './documentLinks';
import type { OpenTarget } from './navigation';

const hover = (text?: string) => text ? markdown(text) : undefined;

function inlayProvider(binding: ProviderBinding) {
  const { monaco, selector, entry } = binding;
  const handles = new WeakMap<languages.InlayHint, { handle: number; model: import('monaco-editor').editor.ITextModel }>();
  const convert = (item: Hint): languages.InlayHint => ({
    label: typeof item.label === 'string' ? item.label :
      item.label.map(part => ({ label: part.label, tooltip: hover(part.tooltip) })),
    position: { lineNumber: item.position.line + 1, column: item.position.character + 1 },
    paddingLeft: item.paddingLeft, paddingRight: item.paddingRight,
    kind: item.kind, tooltip: hover(item.tooltip), textEdits: item.edits?.map(textEdit),
  });
  return monaco.languages.registerInlayHintsProvider(selector, {
    displayName: entry.owner,
    provideInlayHints: async (model, range, token) => {
      const result = await binding.request('inlays', model, token, { range: toSpan(range) });
      if (!result) return;
      const hints = result.map(item => {
        const hint = convert(item);
        if (item.handle) handles.set(hint, { model, handle: item.handle });
        return hint;
      });
      return { hints, dispose() { hints.forEach(hint => handles.delete(hint)); } };
    },
    resolveInlayHint: async (hint, token) => {
      const record = handles.get(hint);
      if (!record) return hint;
      const result = await binding.request('inlays', record.model, token, { resolve: record.handle });
      return result?.length && handles.has(hint) ? convert(result[0]) : hint;
    },
  });
}

export function documentFeatures(binding: ProviderBinding, open?: OpenTarget): IDisposable | undefined {
  const { monaco, selector, entry } = binding;
  switch (entry.kind) {
    case 'links': return documentLinks(binding, open);
    case 'inlays': return inlayProvider(binding);
    case 'colors': return monaco.languages.registerColorProvider(selector, {
      provideDocumentColors: async (model, token) => {
        const result = await binding.request('colors', model, token, {});
        return result?.phase === 'list' ? result.items.map(item =>
          ({ color: item.color, range: rangeOf(item.range) })) : null;
      },
      provideColorPresentations: async (model, info, token) => {
        const result = await binding.request('colors', model, token, { color: {
          red: info.color.red, green: info.color.green, blue: info.color.blue, alpha: info.color.alpha,
        }, range: toSpan(info.range) });
        return result?.phase === 'presentations' ? result.items.map(item => ({
          label: item.label,
          textEdit: item.edit && textEdit(item.edit),
          additionalTextEdits: item.additional?.map(textEdit),
        })) : null;
      },
    });
    case 'linked': return monaco.languages.registerLinkedEditingRangeProvider(selector, {
      provideLinkedEditingRanges: async (model, position, token) => {
        const result = await binding.request('linked', model, token, { position: toPosition(position) });
        if (!result || result.length < 2) return null;
        const ranges = result.map(item => monaco.Range.lift(rangeOf(item))).sort(monaco.Range.compareRangesUsingStarts);
        const first = model.getValueInRange(ranges[0]);
        if (!first || !ranges.some(range => range.containsPosition(position)) ||
            ranges.some((range, i) => !model.validateRange(range).equalsRange(range) ||
              model.getValueInRange(range) !== first ||
              (i > 0 && range.getStartPosition().isBefore(ranges[i - 1].getEndPosition())))) return null;
        return { ranges };
      },
    });
  }
}
