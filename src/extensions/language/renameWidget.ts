import type { editor, CancellationToken } from 'monaco-editor';
import type { RenameResult } from '../../../electron/extensions/domain/providers';
import type { MonacoApi } from './binding';
import './rename.css';

type Editor = editor.IStandaloneCodeEditor;

export function renameInput(editor: Editor, monaco: MonacoApi,
  location: Extract<RenameResult, { phase: 'location' }>, token: CancellationToken) {
  return new Promise<string | undefined>(resolve => {
    if (token.isCancellationRequested || !editor.hasTextFocus()) { resolve(undefined); return; }
    const root = document.createElement('div');
    root.className = 'forge-rename';
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Nuevo nombre del símbolo');
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 4096;
    input.value = location.placeholder;
    const hint = document.createElement('div');
    hint.className = 'forge-rename-hint';
    hint.textContent = 'Intro para aplicar · Esc para cancelar';
    hint.id = 'forge-rename-' + editor.getId();
    input.setAttribute('aria-describedby', hint.id);
    root.append(input, hint);
    const placement = monaco.editor.ContentWidgetPositionPreference;
    const widget: editor.IContentWidget = {
      getId: () => 'forge.rename.input',
      getDomNode: () => root,
      allowEditorOverflow: true,
      getPosition: () => ({
        position: { lineNumber: location.range.startLine + 1, column: location.range.startCharacter + 1 },
        preference: [placement.BELOW, placement.ABOVE],
      }),
    };
    let done = false;
    const finish = (value?: string, focus = false) => {
      if (done) return;
      done = true;
      listener.dispose();
      editor.removeContentWidget(widget);
      if (focus) editor.focus();
      resolve(value);
    };
    const listener = token.onCancellationRequested(() => finish());
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); finish(undefined, true); }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (input.value.trim()) finish(input.value, true);
        else hint.textContent = 'El nombre no puede estar vacío.';
      }
    });
    input.addEventListener('blur', () => finish());
    editor.addContentWidget(widget);
    editor.render(true);
    input.focus();
    input.select();
  });
}

/** A short-lived, non-modal live region scoped to the editor. */
export function reportRename(editor: Editor, message: string) {
  const host = editor.getDomNode()?.parentElement;
  if (!host) return;
  host.querySelector('.forge-rename-result')?.remove();
  const output = document.createElement('div');
  output.className = 'forge-rename-result';
  output.setAttribute('role', 'status');
  host.append(output);
  requestAnimationFrame(() => { output.textContent = message; });
  setTimeout(() => output.remove(), 4200);
}
