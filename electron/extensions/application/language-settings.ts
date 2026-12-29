import { languageIds, type LanguageBlock } from '../domain/language-settings';

type Values = Record<string, unknown>;
type Scope = 'defaultLanguageValue' | 'globalLanguageValue' | 'workspaceLanguageValue';

export function collectLanguageBlocks(defaults: Values[], user: Values, workspace: Values,
  allowed: (key: string, value: unknown) => boolean) {
  const groups = new Map<string, Map<string, LanguageBlock>>();
  function add(source: Values, scope: Scope) {
    for (const [selector, content] of Object.entries(source)) {
      const ids = languageIds(selector);
      if (!ids.length || !content || typeof content !== 'object' || Array.isArray(content)) continue;
      for (const [key, value] of Object.entries(content)) {
        if (!allowed(key, value) || value === undefined) continue;
        let blocks = groups.get(key);
        if (!blocks) groups.set(key, blocks = new Map());
        let block = blocks.get(selector);
        // Selectors are manifest/workspace data. Keep change comparisons bounded.
        if (!block && blocks.size >= 128) continue;
        if (!block) blocks.set(selector, block = { ids });
        block[scope] = value;
      }
    }
  }
  for (const values of defaults) add(values, 'defaultLanguageValue');
  add(user, 'globalLanguageValue');
  add(workspace, 'workspaceLanguageValue');
  return groups;
}

export function writeLanguageBlock(values: Values, language: string, key: string, value: unknown) {
  const selector = '[' + language + ']';
  const previous = values[selector];
  if (previous !== undefined && (!previous || typeof previous !== 'object' || Array.isArray(previous)))
    throw new Error('El bloque de configuración del lenguaje no es un objeto.');
  const next: Values = { ...previous as Values };
  if (value === undefined) delete next[key];
  else next[key] = value;
  if (Object.keys(next).length) values[selector] = next;
  else delete values[selector];
}
