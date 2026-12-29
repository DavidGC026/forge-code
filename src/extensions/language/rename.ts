import type { editor, IDisposable } from 'monaco-editor';
import { documentMatcher } from '../../../electron/extensions/domain/document-matcher';
import { toPosition, type ProviderBinding } from './binding';
import { renameInput, reportRename } from './renameWidget';

type Editor = editor.IStandaloneCodeEditor;
type Provider = { binding: ProviderBinding; score: ReturnType<typeof documentMatcher> };

/** Standalone Monaco applies a WorkspaceEdit only to mounted models and
 * announces success even for an empty edit. Use a workbench action so that
 * F2, the context menu and the palette all share Forge's reviewed edits. */
class Renames {
  private providers = new Set<Provider>();
  private listeners = new Set<() => void>();

  register(binding: ProviderBinding): IDisposable | undefined {
    if (binding.entry.kind !== 'rename') return;
    const provider = { binding, score: documentMatcher(binding.entry.filters) };
    this.providers.add(provider);
    this.listeners.forEach(update => update());
    return { dispose: () => {
      this.providers.delete(provider);
      this.listeners.forEach(update => update());
    } };
  }

  attach(editor: Editor) {
    let action: IDisposable | undefined;
    let cancel: (() => void) | undefined;
    const refresh = () => {
      cancel?.();
      action?.dispose();
      action = undefined;
      const model = editor.getModel();
      if (!model) return;
      const { uri } = model;
      const doc = { uri, languageId: model.getLanguageId(), resource: uri.scheme === 'file' ? uri.fsPath : uri.toString() };
      const choices = [...this.providers].map(provider => ({ ...provider, rank: provider.score(doc) }))
        .filter(p => p.rank > 0).sort((a, b) => b.rank - a.rank || b.binding.entry.key - a.binding.entry.key);
      if (!choices.length) return;
      const { monaco } = choices[0].binding;
      action = editor.addAction({
        id: 'forge.action.rename', label: 'Renombrar símbolo', keybindings: [monaco.KeyCode.F2],
        keybindingContext: 'editorTextFocus', precondition: '!editorReadonly',
        contextMenuGroupId: '1_modification', contextMenuOrder: 1,
        run: async () => {
          cancel?.();
          editor.focus();
          const position = editor.getPosition();
          if (!position || model !== editor.getModel()) return;
          const source = new monaco.CancellationTokenSource();
          const stop = () => source.cancel();
          cancel = stop;
          const listeners = [model.onDidChangeContent(stop), model.onWillDispose(stop), editor.onDidChangeCursorPosition(stop)];
          try {
            const point = toPosition(position);
            let rejection = '';
            for (const { binding } of choices) {
              const result = await binding.request('rename', model, source.token, { position: point });
              if (source.token.isCancellationRequested) return;
              if (result?.phase === 'reject') rejection ||= result.message;
              if (result?.phase !== 'location') continue;
              const newName = await renameInput(editor, monaco, result, source.token);
              if (source.token.isCancellationRequested || !newName || newName === result.placeholder) return;
              const answer = await binding.request('rename', model, source.token, { position: point, newName });
              if (source.token.isCancellationRequested) return;
              if (answer?.phase !== 'edit') {
                reportRename(editor, answer?.phase === 'reject' ? answer.message : 'No se recibieron cambios.');
                return;
              }
              const applied = await binding.invoke(answer.handle);
              if (model.isDisposed() || editor.getModel() !== model) return;
              const total = answer.edits === 1 ? '1 cambio' : answer.edits + ' cambios';
              const files = answer.files === 1 ? '1 archivo' : answer.files + ' archivos';
              reportRename(editor, applied ? total + ' en ' + files : 'No se completó el cambio de nombre.');
              return;
            }
            if (rejection) reportRename(editor, rejection);
            else await editor.getAction('editor.action.rename')?.run();
          } finally {
            for (const listener of listeners) listener.dispose();
            if (cancel === stop) cancel = undefined;
            source.dispose();
          }
        },
      });
    };
    this.listeners.add(refresh);
    const listeners = [editor.onDidChangeModel(refresh), editor.onDidChangeModelLanguage(refresh)];
    editor.onDidDispose(() => {
      this.listeners.delete(refresh);
      cancel?.();
      action?.dispose();
      listeners.forEach(listener => listener.dispose());
    });
    refresh();
  }
}

export const renames = new Renames();
