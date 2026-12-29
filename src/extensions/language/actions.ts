import type { IDisposable } from 'monaco-editor';
import type { ActionHandle } from '../../../electron/extensions/domain/providers';
import { rangeOf, toSpan, type ProviderBinding } from './binding';

export function codeActions(binding: ProviderBinding): IDisposable | undefined {
  const { monaco, entry, selector } = binding;
  if (entry.kind !== 'actions' && entry.kind !== 'lenses') return;
  const id = 'forge.extension.action.' + entry.key;
  const command = ({ handle, title, tooltip }: ActionHandle) => ({ id, title, tooltip, arguments: [handle] });
  const provider = entry.kind === 'actions' ? monaco.languages.registerCodeActionProvider(selector, {
    provideCodeActions: async (model, range, context, token) => {
      const value = await binding.request('actions', model, token, {
        range: toSpan(range), triggerKind: context.trigger, only: context.only,
      });
      if (!value) return null;
      return {
        actions: value.map(item => ({
          title: item.title, disabled: item.disabled, isPreferred: item.preferred, kind: item.kind,
          command: command(item),
        })),
        // Monaco may close the menu before dispatch. Tickets are retired by
        // the document version and bounded even for a long-lived tab.
        dispose() {},
      };
    },
  }, { providedCodeActionKinds: entry.actionKinds }) : monaco.languages.registerCodeLensProvider(selector, {
    provideCodeLenses: async (model, token) => {
      const value = await binding.request('lenses', model, token, {});
      return value ? { lenses: value.map(item => ({ range: rangeOf(item.range), command: command(item) })) } : null;
    },
  });
  const action = monaco.editor.registerCommand(id, async (_accessor, handle: number) => {
    if (!Number.isSafeInteger(handle)) return;
    if (!await binding.invoke(handle)) console.warn('[forge:ext] Acción caducada o rechazada.', entry.owner);
  });
  return { dispose() { action.dispose(); provider.dispose(); } };
}
