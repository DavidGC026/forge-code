import type { IDisposable } from 'monaco-editor';
import { markdown, rangeOf, textEdit, toPosition, toSpan, type ProviderBinding } from './binding';
import { completions } from './completions';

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
    case 'completion': return completions(binding);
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
