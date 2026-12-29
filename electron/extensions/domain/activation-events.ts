/**
 * Activation events: parsing and matching.
 *
 * Pure domain vocabulary — no host, no filesystem — because deciding *who*
 * should wake up is a question about manifests, and the answer must be
 * testable without a process. Actually waking them is the activation
 * service's job.
 *
 * The set Forge understands is the one the design fixes for Milestone 3
 * (§5): `*`, `onStartupFinished`, `onCommand:`, `onView:`, `onLanguage:` and
 * `workspaceContains:`. Anything else is recognised as *unknown* rather
 * than silently ignored, so the compatibility report can say which
 * extensions ask for something Forge cannot trigger yet.
 */

export type ActivationEvent =
  /** VS Code's `*`: activate as early as possible. */
  | { kind: 'star' }
  | { kind: 'uri' }
  | { kind: 'debug'; event: string }
  | { kind: 'notebook'; type: string }
  | { kind: 'customEditor'; type: string }
  | { kind: 'webviewPanel'; type: string }
  | { kind: 'task'; type: string }
  | { kind: 'fileSystem'; scheme: string }
  | { kind: 'authentication'; provider: string }
  | { kind: 'workspaceSymbol' }
  | { kind: 'startupFinished' }
  | { kind: 'command'; command: string }
  | { kind: 'view'; view: string }
  | { kind: 'language'; language: string }
  | { kind: 'workspaceContains'; pattern: string }
  /** Declared by the extension but not dispatchable by Forge yet. */
  | { kind: 'unknown'; raw: string };

export function parseActivationEvent(raw: string): ActivationEvent {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return { kind: 'unknown', raw: String(raw) };
  if (value === '*') return { kind: 'star' };
  if (/^onDebug(?:(InitialConfigurations|DynamicConfigurations)(:[\w.-]+)?|(Resolve|AdapterProtocolTracker):[\w.*-]+)?$/.test(value))
    return { kind: 'debug', event: value };
  if (value === 'onWorkspaceSymbol') return { kind: 'workspaceSymbol' };
  if (value === 'onUri') return { kind: 'uri' };
  if (value === 'onLanguage') return { kind: 'language', language: '*' };
  if (value === 'onStartupFinished') return { kind: 'startupFinished' };

  const separator = value.indexOf(':');
  if (separator === -1) return { kind: 'unknown', raw: value };
  const prefix = value.slice(0, separator);
  const argument = value.slice(separator + 1).trim();
  if (!argument) return { kind: 'unknown', raw: value };

  switch (prefix) {
    case 'onNotebook': return { kind: 'notebook', type: argument };
    case 'onCustomEditor': return { kind: 'customEditor', type: argument };
    case 'onWebviewPanel': return { kind: 'webviewPanel', type: argument };
    case 'onFileSystem': return { kind: 'fileSystem', scheme: argument };
    case 'onTaskType': return { kind: 'task', type: argument };
    case 'onAuthenticationRequest': return { kind: 'authentication', provider: argument };
    case 'onCommand':
      return { kind: 'command', command: argument };
    case 'onView':
      return { kind: 'view', view: argument };
    case 'onLanguage':
      return { kind: 'language', language: argument };
    case 'workspaceContains':
      return { kind: 'workspaceContains', pattern: argument };
    default:
      return { kind: 'unknown', raw: value };
  }
}

/** A trigger the workbench reports. `workspaceContains` is not here: it is
 *  resolved against the filesystem when a workspace opens, not fired. */
export type ActivationTrigger =
  | { kind: 'workspaceSymbol' }
  | { kind: 'startupFinished' }
  | { kind: 'command'; command: string }
  | { kind: 'view'; view: string }
  | { kind: 'language'; language: string };

/**
 * Whether a declared event is satisfied by a trigger. `*` matches startup
 * only: VS Code activates it eagerly, and folding it into every trigger
 * would make a `*` extension activate again on each language.
 */
export function matchesTrigger(event: ActivationEvent, trigger: ActivationTrigger): boolean {
  switch (event.kind) {
    case 'workspaceSymbol': return trigger.kind === 'workspaceSymbol';
    case 'star':
    case 'startupFinished':
      return trigger.kind === 'startupFinished';
    case 'command':
      return trigger.kind === 'command' && event.command === trigger.command;
    case 'view':
      return trigger.kind === 'view' && event.view === trigger.view;
    case 'language':
      return trigger.kind === 'language' && (event.language === '*' || event.language === trigger.language);
    default:
      return false;
  }
}

/**
 * Matches a `workspaceContains:` pattern against a workspace-relative path.
 *
 * The supported subset is glob-as-VS-Code-uses-it in practice: `*` (no
 * separator), `**` (any depth), `?`, and brace alternation `{a,b}`. It is
 * translated to a RegExp rather than pulled from a dependency because the
 * pattern comes from a manifest and must not be able to do anything but
 * match — no filesystem, no backtracking bomb via `**` chains.
 */
export function matchesWorkspacePattern(pattern: string, relativePath: string): boolean {
  const regex = globToRegExp(pattern);
  return regex.test(relativePath.split('\\').join('/'));
}

const GLOB_CACHE = new Map<string, RegExp>();

function globToRegExp(pattern: string): RegExp {
  const cached = GLOB_CACHE.get(pattern);
  if (cached) return cached;

  let out = '';
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        // `**/` may match zero segments, which is what makes
        // `**/package.json` find the file at the root too.
        if (pattern[index + 2] === '/') {
          out += '(?:.*/)?';
          index += 3;
          continue;
        }
        out += '.*';
        index += 2;
        continue;
      }
      out += '[^/]*';
      index += 1;
      continue;
    }
    if (char === '?') {
      out += '[^/]';
      index += 1;
      continue;
    }
    if (char === '{') {
      const close = pattern.indexOf('}', index);
      if (close !== -1) {
        const alternatives = pattern.slice(index + 1, close).split(',');
        out += `(?:${alternatives.map(escapeRegExp).join('|')})`;
        index = close + 1;
        continue;
      }
    }
    out += escapeRegExp(char);
    index += 1;
  }

  const regex = new RegExp(`^${out}$`);
  GLOB_CACHE.set(pattern, regex);
  return regex;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Modern manifests can omit activation events for their own commands
 * views and languages. Do not assign handlers to purely declarative extensions. */
export function effectiveActivationEvents(manifest: {
  main: string | null; browser?: string | null; activationEvents: readonly string[];
  notebooks?: readonly { type: string }[];
  customEditors?: readonly { viewType: string }[];
  debuggers?: readonly { type: string }[];
  taskDefinitions?: readonly { type: string }[];
  authentication?: readonly { id: string }[];
  views?: readonly { id: string }[];
  commands: readonly { command: string }[]; languages: readonly { id: string }[];
}): string[] {
  const events = new Set(manifest.activationEvents);
  if (manifest.main || manifest.browser) {
    for (const { type } of manifest.notebooks ?? []) if (type) events.add('onNotebook:' + type);
    for (const { viewType } of manifest.customEditors ?? []) if (viewType) events.add('onCustomEditor:' + viewType);
    for (const { type } of manifest.debuggers ?? []) if (type) events.add('onDebugResolve:' + type);
    for (const { type } of manifest.taskDefinitions ?? []) if (type) events.add('onTaskType:' + type);
    for (const { id } of manifest.authentication ?? []) if (id) events.add('onAuthenticationRequest:' + id);
    for (const { command } of manifest.commands) if (command) events.add('onCommand:' + command);
    for (const { id } of manifest.views ?? []) if (id) events.add('onView:' + id);
    for (const { id } of manifest.languages) if (id) events.add('onLanguage:' + id);
  }
  return [...events];
}
