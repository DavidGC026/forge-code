import type { Disposable } from './contributionRegistry';

// ── Keybindings ─────────────────────────────────────────────────────────

/** Declarative binding as it arrives in the extension payload. Structural
 *  twin of `ExtensionKeybinding` in types.ts, declared locally so this
 *  module stays importable without the workbench type barrel. */
export interface ExtensionKeybindingContribution {
  command: string;
  key: string;
  mac: string | null;
  linux: string | null;
  win: string | null;
  when: string | null;
}

export type KeybindingPlatform = 'mac' | 'win' | 'linux';

/** The subset of KeyboardEvent the dispatcher needs (DOM-free for tests). */
export interface KeyStrokeEvent {
  key: string;
  repeat?: boolean;
  isComposing?: boolean;
  code?: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export interface ParsedChord {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  key: string;
}

/** VS Code key names → `KeyboardEvent.key` (lowercased) equivalents. */
const KEY_NAME_TO_EVENT_KEY: Record<string, string> = {
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
  space: ' ',
  escape: 'escape',
  enter: 'enter',
  tab: 'tab',
  backspace: 'backspace',
  delete: 'delete',
  insert: 'insert',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pagedown: 'pagedown',
};

/** Parse one keystroke of a binding. */
export function parseChord(chord: string): ParsedChord | null {
  if (/\s/.test(chord.trim())) return null;
  const parsed: ParsedChord = { ctrl: false, shift: false, alt: false, meta: false, key: '' };
  for (const rawPart of chord.split('+')) {
    const part = rawPart.trim().toLowerCase();
    if (!part) return null;
    if (part === 'ctrl' || part === 'control') parsed.ctrl = true;
    else if (part === 'shift') parsed.shift = true;
    else if (part === 'alt' || part === 'option') parsed.alt = true;
    else if (part === 'cmd' || part === 'meta' || part === 'win') parsed.meta = true;
    else if (parsed.key) return null; // two non-modifier parts
    else parsed.key = Object.prototype.hasOwnProperty.call(KEY_NAME_TO_EVENT_KEY, part) ? KEY_NAME_TO_EVENT_KEY[part] : part;
  }
  return parsed.key ? parsed : null;
}

/** Chord to resolve on `platform`, falling back to the default `key`. */
export function chordForPlatform(
  binding: ExtensionKeybindingContribution,
  platform: KeybindingPlatform,
): string {
  const specific = platform === 'mac' ? binding.mac : platform === 'win' ? binding.win : binding.linux;
  return specific ?? binding.key;
}

export function matchesStroke(chord: ParsedChord, event: KeyStrokeEvent): boolean {
  return (
    chord.ctrl === event.ctrlKey &&
    chord.shift === event.shiftKey &&
    chord.alt === event.altKey &&
    chord.meta === event.metaKey &&
    chord.key === event.key.toLowerCase()
  );
}

// ── Human-readable summaries ────────────────────────────────────────────
// What the extension detail view shows: the commands an extension
// declares, each with the shortcut that reaches it on this platform.

/** `KeyboardEvent.key` values → the labels VS Code prints. */
const EVENT_KEY_TO_LABEL: Record<string, string> = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  ' ': 'Space',
  escape: 'Esc',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

function render(parsed: ParsedChord, platform: KeybindingPlatform): string {
  const key =
    Object.prototype.hasOwnProperty.call(EVENT_KEY_TO_LABEL, parsed.key) ? EVENT_KEY_TO_LABEL[parsed.key] :
    (parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key.replace(/^f(\d+)$/, 'F$1'));
  if (platform === 'mac') {
    return `${parsed.ctrl ? '⌃' : ''}${parsed.alt ? '⌥' : ''}${parsed.shift ? '⇧' : ''}${parsed.meta ? '⌘' : ''}${key}`;
  }
  const parts: string[] = [];
  if (parsed.ctrl) parts.push('Ctrl');
  if (parsed.shift) parts.push('Shift');
  if (parsed.alt) parts.push('Alt');
  if (parsed.meta) parts.push(platform === 'win' ? 'Win' : 'Super');
  parts.push(key);
  return parts.join('+');
}

export function parseSequence(chord: string): ParsedChord[] | null {
  if (chord.length > 128) return null;
  const keys = chord.trim().split(/\s+/).map(parseChord);
  if (keys.length > 2 || !keys.every((key): key is ParsedChord => !!key)) return null;
  const first = keys[0];
  // No printable prefixes: typing into a buffer must never start a sequence.
  if (keys.length > 1 && !first.ctrl && !first.meta && !first.alt && !/^f(?:[1-9]|1\d|2[0-4])$/.test(first.key))
    return null;
  return keys;
}

export function formatChord(chord: string, platform: KeybindingPlatform): string | null {
  return parseSequence(chord)?.map(key => render(key, platform)).join(' ') ?? null;
}

/** A command as the detail view lists it. */
export interface CommandSummary {
  command: string;
  /** Category-prefixed title, falling back to the raw id. */
  title: string;
  enablement: string | null;
  /** Shortcuts reaching this command on `platform`, in declaration order.
   *  `label` is null for chords Forge cannot dispatch yet. */
  keybindings: { label: string | null; chord: string; when: string | null }[];
}

/** Pairs an extension's declared commands with its keybindings. Bindings
 *  that target a command the extension does not declare are listed too —
 *  VS Code allows re-binding another extension's (or a built-in) command,
 *  and hiding them would misrepresent what the extension changes. */
export function summarizeCommands(
  extension: {
    commands: { command: string; title: string; category: string | null; enablement: string | null }[];
    keybindings: ExtensionKeybindingContribution[];
  },
  platform: KeybindingPlatform,
): CommandSummary[] {
  const summaries = new Map<string, CommandSummary>();
  for (const cmd of extension.commands ?? []) {
    summaries.set(cmd.command, {
      command: cmd.command,
      title: cmd.category ? `${cmd.category}: ${cmd.title}` : cmd.title,
      enablement: cmd.enablement,
      keybindings: [],
    });
  }
  for (const binding of extension.keybindings ?? []) {
    let summary = summaries.get(binding.command);
    if (!summary) {
      summary = {
        command: binding.command,
        title: binding.command,
        enablement: null,
        keybindings: [],
      };
      summaries.set(binding.command, summary);
    }
    const chord = chordForPlatform(binding, platform);
    summary.keybindings.push({
      label: formatChord(chord, platform),
      chord,
      when: binding.when,
    });
  }
  return [...summaries.values()];
}


export interface KeybindingServiceOptions {
  matchWhen: (expression: string | null) => boolean;
  execute: (command: string) => boolean;
  available?: (command: string) => boolean;
  platform?: KeybindingPlatform;
  warn?: (message: string) => void;
}

export interface RegisteredKeybinding {
  keys: ParsedChord[];
  command: string;
  when: string | null;
}

export function detectPlatform(): KeybindingPlatform {
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform.toLowerCase();
  if (platform.includes('mac')) return 'mac';
  if (platform.includes('win')) return 'win';
  return 'linux';
}

export class KeybindingService {
  private readonly bindings: RegisteredKeybinding[] = [];
  private readonly options: KeybindingServiceOptions;
  private readonly platform: KeybindingPlatform;
  private pending: RegisteredKeybinding[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private readonly listeners = new Set<() => void>();

  constructor(options: KeybindingServiceOptions) {
    this.options = options;
    this.platform = options.platform ?? detectPlatform();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  prefix = () => this.pending.length ? render(this.pending[0].keys[0], this.platform) : '';

  cancel = () => {
    if (!this.pending.length) return;
    clearTimeout(this.timer);
    this.pending = [];
    for (const listener of this.listeners) listener();
  };

  register(binding: ExtensionKeybindingContribution): Disposable {
    const text = chordForPlatform(binding, this.platform);
    const keys = parseSequence(text);
    if (!keys) {
      (this.options.warn ?? console.warn)('Atajo de extensión no admitido para ' + binding.command);
      return { dispose: () => {} };
    }
    const entry = { keys, command: binding.command, when: binding.when };
    this.bindings.push(entry);
    return {
      dispose: () => {
        const index = this.bindings.indexOf(entry);
        if (index >= 0) this.bindings.splice(index, 1);
        if (this.pending.includes(entry)) this.cancel();
      },
    };
  }

  private enabled(binding: RegisteredKeybinding) {
    return this.options.matchWhen(binding.when) && (this.options.available?.(binding.command) ?? true);
  }

  activeChords() {
    return this.bindings.filter(binding => binding.keys.length === 2 && this.enabled(binding));
  }

  run(binding: RegisteredKeybinding) {
    return this.bindings.includes(binding) && this.enabled(binding) && this.options.execute(binding.command);
  }

  /** An unmatched second stroke stays available to ordinary editor commands.
   * Re-check context and command presence after the prefix, including when a
   * contribution was withdrawn while the user was typing. */
  dispatch(event: KeyStrokeEvent): boolean {
    if (event.isComposing || event.key === 'Dead' || event.key === 'Process') {
      this.cancel();
      return false;
    }
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) return false;
    if (this.pending.length) {
      if (event.repeat) return true;
      const candidates = this.pending;
      this.cancel();
      if (event.key === 'Escape') return true;
      const found = candidates.find(b => matchesStroke(b.keys[1], event) && this.enabled(b));
      return !!found && this.options.execute(found.command);
    }
    for (let i = this.bindings.length - 1; i >= 0; i--) {
      const binding = this.bindings[i];
      if (!matchesStroke(binding.keys[0], event) || !this.enabled(binding)) continue;
      if (binding.keys.length === 1) return this.options.execute(binding.command);
      if (event.repeat) return false;
      this.pending = this.activeChords().filter(b => matchesStroke(b.keys[0], event)).reverse();
      this.timer = setTimeout(this.cancel, 3000);
      for (const listener of this.listeners) listener();
      return true;
    }
    return false;
  }
}
