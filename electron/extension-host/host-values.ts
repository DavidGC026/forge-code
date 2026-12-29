import { validPanel } from '../extensions/domain/editor-tabs';
import { isExtensionHostDescriptor, type ExtensionHostDescriptor } from '../extensions/domain/rpc-protocol';

/** Validates one editor at the edge: an editor without a uri, or with
 *  selections that are not numbers, would produce a caret nobody can trust. */
export function isEditorState(value: unknown): value is {
  uri: string;
  viewColumn: number;
  selections: {
    anchorLine: number;
    anchorCharacter: number;
    activeLine: number;
    activeCharacter: number;
  }[];
} {
  if (value === null || typeof value !== 'object') return false;
  const state = value as Record<string, unknown>;
  if (typeof state.uri !== 'string' || !state.uri) return false;
  if (state.panel !== undefined && (!state.uri.startsWith('forge-tab:') || !validPanel(state.panel))) return false;
  if (!Array.isArray(state.selections)) return false;
  return state.selections.every((selection) => (
    selection !== null
    && typeof selection === 'object'
    && ['anchorLine', 'anchorCharacter', 'activeLine', 'activeCharacter'].every(
      (key) => typeof (selection as Record<string, unknown>)[key] === 'number',
    )
  ));
}

/** Full state for an opened document; missing fields take the neutral value
 *  rather than being guessed from the previous revision. */
export function toDocumentState(uri: string, raw: Record<string, unknown>): {
  uri: string;
  languageId: string;
  version: number;
  content: string;
  isDirty: boolean;
} {
  return {
    uri,
    languageId: typeof raw.languageId === 'string' ? raw.languageId : 'plaintext',
    version: typeof raw.version === 'number' ? raw.version : 1,
    content: typeof raw.content === 'string' ? raw.content : '',
    isDirty: raw.isDirty === true,
  };
}

/** Partial patch: only what actually arrived is applied, so a `save` that
 *  carries no content does not blank the document. */
export function toDocumentPatch(raw: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (typeof raw.languageId === 'string') patch.languageId = raw.languageId;
  if (typeof raw.version === 'number') patch.version = raw.version;
  if (typeof raw.content === 'string') patch.content = raw.content;
  if (typeof raw.isDirty === 'boolean') patch.isDirty = raw.isDirty;
  return patch;
}

/** Accepts only a plain object of values; anything else reads as empty
 *  rather than letting a malformed payload shadow the real settings. */
export function plainRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

/**
 * A command may return anything — a Disposable, a class instance, a live
 * editor object. Only what survives structured clone can travel, so the
 * value is probed here: unclonable results become `undefined` with a log,
 * which is far better than an exception thrown by `postMessage` after the
 * responder already promised an answer.
 */
export function serializable(value: unknown, warn: (message: string) => void, command: string): unknown {
  if (value === undefined || value === null) return value;
  const kind = typeof value;
  if (kind === 'string' || kind === 'number' || kind === 'boolean') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    warn(`el resultado de "${command}" no es serializable; se descarta`);
    return undefined;
  }
}

/** Validates the descriptor list at the edge; invalid entries are dropped and
 *  reported, never guessed at. */
export function descriptorsFrom(value: unknown, warn: (message: string) => void): ExtensionHostDescriptor[] {
  if (!Array.isArray(value)) return [];
  const descriptors: ExtensionHostDescriptor[] = [];
  for (const entry of value) {
    if (isExtensionHostDescriptor(entry)) descriptors.push(entry);
    else warn(`descriptor de extensión inválido descartado: ${JSON.stringify(entry)}`);
  }
  return descriptors;
}
