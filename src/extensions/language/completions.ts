import type { editor, languages } from 'monaco-editor';
import { markdown, rangeOf, textEdit, toPosition, type ProviderBinding } from './binding';

// VS Code and Monaco assign different ordinals to their completion kinds.
const completionKinds: languages.CompletionItemKind[] = [
  18, 0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 13, 15, 17, 28, 19, 20, 21, 23, 16, 14, 6, 10, 11, 24, 25, 26,
];

export function completions(binding: ProviderBinding) {
  const { monaco, entry, selector } = binding;
  const api = monaco.languages;
  const records = new WeakMap<languages.CompletionItem, { model: editor.ITextModel; handle: number }>();
  return api.registerCompletionItemProvider(selector, {
    triggerCharacters: entry.triggers,
    provideCompletionItems: async (model, p, context, token) => {
      const word = model.getWordUntilPosition(p);
      const value = await binding.request('completion', model, token, {
        position: toPosition(p), triggerKind: context.triggerKind, triggerCharacter: context.triggerCharacter,
      });
      if (!value) return null;
      const suggestions = value.items.map(item => {
        const range = item.range ? rangeOf(item.range) : {
          startLineNumber: p.lineNumber, endLineNumber: p.lineNumber,
          startColumn: word.startColumn, endColumn: p.column,
        };
        const rules = (item.snippet ? api.CompletionItemInsertTextRule.InsertAsSnippet : 0)
          | (item.keepWhitespace ? api.CompletionItemInsertTextRule.KeepWhitespace : 0);
        const suggestion: languages.CompletionItem = {
          label: item.labelDetail || item.description
            ? { label: item.label, detail: item.labelDetail, description: item.description } : item.label,
          kind: completionKinds[item.kind] ?? api.CompletionItemKind.Text,
          tags: item.deprecated ? [api.CompletionItemTag.Deprecated] : undefined,
          detail: item.detail, documentation: item.documentation ? markdown(item.documentation) : undefined,
          insertText: item.text, insertTextRules: rules || undefined,
          range: item.replaceRange ? { insert: range, replace: rangeOf(item.replaceRange) } : range,
          sortText: item.sortText, filterText: item.filterText,
          preselect: item.preselect, additionalTextEdits: item.additionalEdits?.map(textEdit),
          commitCharacters: item.commitCharacters,
        };
        if (item.handle !== undefined) records.set(suggestion, { model, handle: item.handle });
        return suggestion;
      });
      return { suggestions, incomplete: value.incomplete };
    },
    resolveCompletionItem: async (item, token) => {
      const record = records.get(item);
      if (!record) return item;
      const result = await binding.request('completion', record.model, token, { resolve: record.handle });
      const info = result?.items[0];
      if (!info || token.isCancellationRequested) return item;
      // A deferred answer must not change which suggestion the user chose.
      return {
        ...item, detail: info.detail ?? item.detail,
        documentation: info.documentation ? markdown(info.documentation) : item.documentation,
        additionalTextEdits: info.additionalEdits?.map(textEdit) ?? item.additionalTextEdits,
      };
    },
  });
}
