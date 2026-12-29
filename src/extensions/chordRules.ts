import type * as MonacoNS from 'monaco-editor';
import { detectPlatform, type KeybindingService, type ParsedChord, type RegisteredKeybinding } from './keybindings.ts';

type Monaco = typeof MonacoNS;
const named = new Map(Object.entries({
  arrowleft: 'LeftArrow', arrowright: 'RightArrow', arrowup: 'UpArrow', arrowdown: 'DownArrow',
  pageup: 'PageUp', pagedown: 'PageDown', ' ': 'Space', '.': 'Period', ',': 'Comma', '/': 'Slash',
  ';': 'Semicolon', "'": 'Quote', '=': 'Equal', '-': 'Minus', '[': 'BracketLeft', ']': 'BracketRight',
  '\\': 'Backslash', '`': 'Backquote',
}));

function code(monaco: Monaco, part: ParsedChord, mac: boolean) {
  const { KeyCode, KeyMod } = monaco;
  const key = part.key;
  const name = /^[a-z]$/.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key :
    named.get(key) ?? key[0].toUpperCase() + key.slice(1);
  const value = KeyCode[name as keyof typeof KeyCode];
  if (typeof value !== 'number' || !value) return;
  return value | (part.alt ? KeyMod.Alt : 0) | (part.shift ? KeyMod.Shift : 0) |
    (part.ctrl ? mac ? KeyMod.WinCtrl : KeyMod.CtrlCmd : 0) | (part.meta ? mac ? KeyMod.CtrlCmd : KeyMod.WinCtrl : 0);
}

// Native shortcuts keep priority at the beginning of a sequence. A second
// stroke such as Ctrl+S belongs to the chord already in progress.
export function reservedPrefix(part: ParsedChord) {
  if (!(part.ctrl || part.meta)) return part.alt && part.shift && part.key === 'h';
  if (part.key === 'p' || part.key === 'tab') return true;
  if (!part.shift && ['s', 'b', '`', 'w'].includes(part.key)) return true;
  return !part.alt && (['+', '-', '_'].includes(part.key) || !part.shift && ['t', '0', '='].includes(part.key));
}

/** Share Monaco's chord resolver when it owns text focus. Otherwise the
 * editor would consume Ctrl+K before the workbench receives the event. */
export class EditorChordRules {
  private current: RegisteredKeybinding[] = [];
  private instance?: Monaco;
  private registrations: MonacoNS.IDisposable[] = [];
  private nonce = 0;

  sync(monaco: Monaco | null, service: KeybindingService) {
    const active = service.activeChords().filter(binding => !reservedPrefix(binding.keys[0]));
    if (monaco === this.instance && this.current.length === active.length &&
        active.every((rule, index) => rule === this.current[index])) return;
    this.registrations.splice(0).forEach(item => item.dispose());
    this.current = active;
    this.instance = monaco ?? undefined;
    if (!monaco || !active.length) return;
    const mac = detectPlatform() === 'mac';
    const rules: MonacoNS.editor.IKeybindingRule[] = [];
    for (const binding of active) {
      const [first, second] = binding.keys.map(key => code(monaco, key, mac));
      if (!first || !second) continue;
      const command = 'forge.keybindings.chord.' + ++this.nonce;
      this.registrations.push(monaco.editor.registerCommand(command, () => { service.run(binding); }));
      rules.push({ keybinding: monaco.KeyMod.chord(first, second), command, when: 'editorTextFocus' });
    }
    if (rules.length) this.registrations.push(monaco.editor.addKeybindingRules(rules));
  }
}
