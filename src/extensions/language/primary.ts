import type { IDisposable, languages } from 'monaco-editor';
import { markdown, rangeOf, textEdit, toPosition, toSpan, type ProviderBinding } from './binding';

// VS Code and Monaco assign different ordinals to their completion kinds.
const completionKinds: languages.CompletionItemKind[] = [
  18, 0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 13, 15, 17, 28, 19, 20, 21, 23, 16, 14, 6, 10, 11, 24, 25, 26,
];

export function primary(binding: ProviderBinding): IDisposable | undefined {
  const { monaco, entry, selector } = binding;
  const api = monaco.languages;
  const displayName = entry.owner;
  switch (entry.kind) {
    case 'format':
      return api.registerDocumentFormattingEditProvider(selector, {
        displayName,
        provideDocumentFormattingEdits: async (model, options, token) =>
          (await binding.request('format', model, token, { options }))?.map(textEdit),
      });
    case 'rangeFormat':
      return api.registerDocumentRangeFormattingEditProvider(selector, {
        displayName,
        provideDocumentRangeFormattingEdits: async (model, range, options, token) =>
          (await binding.request('rangeFormat', model, token, { range: toSpan(range), options }))?.map(textEdit),
      });
    case 'typeFormat':
      return api.registerOnTypeFormattingEditProvider(selector, {
        autoFormatTriggerCharacters: entry.triggers,
        provideOnTypeFormattingEdits: async (model, p, triggerCharacter, options, token) =>
          (await binding.request('typeFormat', model, token, { triggerCharacter, position: toPosition(p), options }))?.map(textEdit),
      });
    case 'hover':
      return api.registerHoverProvider(selector, {
        provideHover: async (model, position, token) => {
          const value = await binding.request('hover', model, token, { position: toPosition(position) });
          return value ? { contents: value.contents.map(markdown), range: value.range && rangeOf(value.range) } : null;
        },
      });
    case 'completion':
      return api.registerCompletionItemProvider(selector, {
        triggerCharacters: entry.triggers,
        provideCompletionItems: async (model, p, context, token) => {
          const range = model.getWordUntilPosition(p);
          const value = await binding.request('completion', model, token, {
            position: toPosition(p), triggerKind: context.triggerKind, triggerCharacter: context.triggerCharacter,
          });
          if (!value) return null;
          const suggestions: languages.CompletionItem[] = value.items.map(item => ({
            label: item.label, kind: completionKinds[item.kind] ?? api.CompletionItemKind.Text,
            detail: item.detail, documentation: item.documentation ? markdown(item.documentation) : undefined,
            insertText: item.text, insertTextRules: item.snippet ? api.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            range: item.range ? rangeOf(item.range) : {
              startLineNumber: p.lineNumber, endLineNumber: p.lineNumber,
              startColumn: range.startColumn, endColumn: p.column,
            },
            sortText: item.sortText, filterText: item.filterText,
            preselect: item.preselect, additionalTextEdits: item.additionalEdits?.map(textEdit),
            commitCharacters: item.commitCharacters,
          }));
          return { suggestions, incomplete: value.incomplete };
        },
      });
    case 'signature':
      return api.registerSignatureHelpProvider(selector, {
        signatureHelpTriggerCharacters: entry.triggers,
        signatureHelpRetriggerCharacters: entry.retriggers,
        provideSignatureHelp: async (model, p, token, context) => {
          const value = await binding.request('signature', model, token, {
            position: toPosition(p), triggerKind: context.triggerKind, triggerCharacter: context.triggerCharacter,
            retrigger: context.isRetrigger,
          });
          return value ? { value, dispose() {} } : null;
        },
      });
  }
}
