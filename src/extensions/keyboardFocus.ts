import { contextKeys } from './contextKeys';
import type { KeybindingService } from './keybindings';

function target(element: EventTarget | null) {
  const node = element instanceof Element ? element : null;
  const editor = !!node?.closest('.monaco-editor');
  const input = !!node?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
  const terminal = !!node?.closest('.xterm');
  const modal = !!node?.closest('dialog,[role="dialog"]');
  return { editor, input, terminal, modal };
}

export function acceptsExtensionKeys(event: KeyboardEvent) {
  const { editor, input, terminal, modal } = target(event.target);
  return !terminal && !modal && (editor || !input) && !event.getModifierState('AltGraph');
}

export function bindKeyboardFocus(service: KeybindingService) {
  const focus = () => {
    service.cancel();
    const { editor, input, terminal } = target(document.activeElement);
    contextKeys.set('editorFocus', editor);
    contextKeys.set('editorTextFocus', editor && input);
    contextKeys.set('textInputFocus', input);
    contextKeys.set('inputFocus', input);
    contextKeys.set('terminalFocus', terminal);
  };
  const continueChord = (e: KeyboardEvent) => {
    if (!service.prefix()) return;
    if (!acceptsExtensionKeys(e) || e.defaultPrevented) { service.cancel(); return; }
    if (service.dispatch(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  window.addEventListener('keydown', continueChord, true);
  window.addEventListener('blur', service.cancel);
  window.addEventListener('pointerdown', service.cancel, true);
  document.addEventListener('focusin', focus);
  document.addEventListener('focusout', focus);
  focus();
  return () => {
    window.removeEventListener('keydown', continueChord, true);
    window.removeEventListener('blur', service.cancel);
    window.removeEventListener('pointerdown', service.cancel, true);
    document.removeEventListener('focusin', focus);
    document.removeEventListener('focusout', focus);
    service.cancel();
  };
}
