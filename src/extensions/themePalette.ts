import { kindForTheme, ColorThemeKind } from '../../electron/extensions/domain/color-theme.ts';
import type * as MonacoNS from 'monaco-editor';
import type { ExtensionTheme, InstalledExtension } from '../types';
import type { SemanticScope, TokenLegend } from '../../electron/extensions/domain/semantic-tokens';

// ── Theme conversion ─────────────────────────────────────────────────────

/**
 * TextMate scope → Monaco (monarch) token mapping, ordered so the first
 * match wins for a given scope. Monaco's built-in tokenizers are far less
 * granular than TextMate, so this is an approximation: enough for the
 * theme's overall palette (comments, strings, keywords, numbers, types…)
 * to come through.
 */
const SCOPE_TO_TOKEN: [string, string][] = [
  ['comment', 'comment'],
  ['punctuation.definition.comment', 'comment'],
  ['string.regexp', 'regexp'],
  ['string', 'string'],
  ['constant.numeric', 'number'],
  ['constant.character', 'string.escape'],
  ['constant.language', 'keyword'],
  ['constant', 'constant'],
  ['variable.parameter', 'variable.parameter'],
  ['variable.language', 'variable.predefined'],
  ['variable', 'variable'],
  ['support.variable', 'variable'],
  ['keyword.operator', 'operator'],
  ['keyword.control', 'keyword'],
  ['keyword', 'keyword'],
  ['storage.type', 'keyword'],
  ['storage.modifier', 'keyword'],
  ['storage', 'keyword'],
  ['entity.name.function', 'function'],
  ['support.function', 'function'],
  ['meta.function-call', 'function'],
  ['entity.name.type', 'type'],
  ['entity.name.class', 'type'],
  ['entity.other.inherited-class', 'type'],
  ['support.type', 'type'],
  ['support.class', 'type'],
  ['entity.name.namespace', 'namespace'],
  ['entity.name.tag', 'tag'],
  ['punctuation.definition.tag', 'tag'],
  ['entity.other.attribute-name', 'attribute.name'],
  ['support.type.property-name', 'key'],
  ['meta.object-literal.key', 'key'],
  ['punctuation', 'delimiter'],
  ['meta.brace', 'delimiter'],
  ['markup.heading', 'strong'],
  ['markup.bold', 'strong'],
  ['markup.italic', 'emphasis'],
  ['invalid', 'invalid'],
];

function scopeToTokens(scope: string): string[] {
  const tokens: string[] = [];
  for (const [prefix, token] of SCOPE_TO_TOKEN) {
    if (scope === prefix || scope.startsWith(prefix + '.') || scope.startsWith(prefix + ' ')) {
      tokens.push(token);
      break;
    }
  }
  return tokens;
}

function normalizeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  // Monaco accepts #RGB, #RGBA, #RRGGBB, #RRGGBBAA.
  if (/^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(v)) return v;
  if (/^#[\da-f]{3,4}$/i.test(v)) return '#' + v.slice(1).split('').map(ch => ch + ch).join('');
  return null;
}

export function themeColors(theme?: ExtensionTheme) {
  const colors: Record<string, string> = {};
  const raw = theme?.data?.colors;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      const color = normalizeColor(value);
      if (color && /^[a-zA-Z][\w.-]{0,255}$/.test(key)) colors[key] = color;
    }
  }
  return colors;
}

type TokenColor = { scope?: unknown; settings?: { foreground?: unknown; fontStyle?: unknown } };
function tokenColors(theme?: ExtensionTheme): TokenColor[] {
  const list = theme?.data?.tokenColors;
  return Array.isArray(list) ? list.filter(entry => !!entry && typeof entry === 'object') : [];
}

export function themeBase(theme: ExtensionTheme): MonacoNS.editor.BuiltinTheme {
  const kind = kindForTheme(theme);
  if (kind === ColorThemeKind.HighContrastLight) return 'hc-light';
  if (kind === ColorThemeKind.HighContrast) return 'hc-black';
  return kind === ColorThemeKind.Light ? 'vs' : 'vs-dark';
}

export function convertVsCodeTheme(
  theme: ExtensionTheme,
): MonacoNS.editor.IStandaloneThemeData {
  const rules: MonacoNS.editor.ITokenThemeRule[] = [];
  const byToken = new Map<string, MonacoNS.editor.ITokenThemeRule>();

  for (const entry of tokenColors(theme)) {
    if (!entry || !entry.settings) continue;
    const scopes = Array.isArray(entry.scope)
      ? entry.scope
      : typeof entry.scope === 'string'
        ? entry.scope.split(',').map((s) => s.trim())
        : ['']; // no scope → default token
    const foreground = normalizeColor(entry.settings.foreground)?.slice(1);
    const fontStyle = typeof entry.settings.fontStyle === 'string' ? entry.settings.fontStyle : undefined;
    if (!foreground && fontStyle === undefined) continue;

    for (const scope of scopes) {
      if (typeof scope !== 'string') continue;
      const targets = scopeToTokens(scope);
      if (/^[\w.-]{0,256}$/.test(scope)) targets.push(scope);
      for (const token of targets) byToken.set(token, {
        token, ...(foreground ? { foreground } : {}), ...(fontStyle !== undefined ? { fontStyle } : {}),
      });
    }
  }

  rules.push(...byToken.values());
  for (const item of semanticColors(theme)) rules.push(item.rule);

  const colors = themeColors(theme);

  return {
    base: themeBase(theme),
    inherit: true,
    rules,
    colors,
  };
}

type Matcher = { type: string; modifiers: string[]; language?: string };
type Rule = Matcher & { rule: MonacoNS.editor.ITokenThemeRule };

function selector(key: string, language?: string): Matcher | undefined {
  if (key.length > 256 || !/^(?:\*|[\w-]+)(?:\.[\w-]+)*(?::[\w+-]+)?$/.test(key)) return;
  const [head, suffix] = key.split(':');
  const [type, ...modifiers] = head.split('.');
  return { type, modifiers, language: suffix ?? language };
}

function semanticColors(theme?: ExtensionTheme) {
  const values = theme?.data?.semanticTokenColors;
  const result: Rule[] = [];
  if (!values || typeof values !== 'object' || Array.isArray(values)) return result;
  for (const [key, value] of Object.entries(values).slice(0, 2048)) {
    const match = selector(key);
    if (!match || !value) continue;
    const settings = (typeof value === 'string' ? { foreground: value } : value) as Record<string, unknown>;
    const foreground = normalizeColor(settings.foreground)?.slice(1);
    const styles = ['italic', 'bold', 'underline', 'strikethrough'];
    const fontStyle = typeof settings.fontStyle === 'string'
      ? settings.fontStyle.split(/\s+/).filter(name => styles.includes(name)).join(' ')
      : styles.some(name => typeof settings[name] === 'boolean')
        ? styles.filter(name => settings[name] === true).join(' ') : undefined;
    if (!foreground && fontStyle === undefined) continue;
    // Monaco matches a single dotted token. A distinct rule lets language
    // qualifiers and unordered modifiers resolve before tokenization.
    const token = (match.type === '*' ? 'semantic' : match.type) + '.forgeStyle' + result.length;
    result.push({ ...match, rule: { token, ...(foreground && { foreground }),
      ...(fontStyle !== undefined && { fontStyle }) } });
  }
  return result;
}

type Choice = Matcher & { token: string; explicit: boolean };
export type SemanticPalette = { enabled: boolean; choices: Choice[] };

function scopeRules(scopes: SemanticScope[], theme?: ExtensionTheme): Choice[] {
  const available = new Set<string>();
  for (const item of tokenColors(theme)) {
    const fields = typeof item?.scope === 'string' ? item.scope.split(',') : item?.scope;
    if (Array.isArray(fields)) for (const field of fields) if (typeof field === 'string') available.add(field.trim());
  }
  const result: Choice[] = [];
  for (const scope of scopes) {
    for (const [key, names] of Object.entries(scope.scopes)) {
      if (result.length >= 2048) return result;
      const match = selector(key, scope.language);
      if (!match) continue;
      const exact = names.find(name => available.has(name));
      const token = exact ?? names.flatMap(scopeToTokens)[0] ?? names[0];
      if (token) result.push({ ...match, token, explicit: false });
    }
  }
  return result;
}

export function semanticPalette(extensions: readonly InstalledExtension[], activeTheme: string): SemanticPalette {
  const active = extensions.filter(ext => ext.enabled !== false);
  const theme = active.flatMap(ext => ext.themes).find(item => item?.id === activeTheme);
  const choices = scopeRules(active.flatMap(ext => ext.semanticTokenScopes ?? []), theme);
  for (const { rule, ...match } of semanticColors(theme)) choices.push({ ...match, token: rule.token, explicit: true });
  return { enabled: theme?.data?.semanticHighlighting !== false, choices };
}

const standard = new Set(('namespace type class enum interface struct typeParameter parameter variable property ' +
  'enumMember event function method macro label comment string keyword number regexp operator decorator').split(' '));

/** Leave lexical TextMate/Monarch coloring in place for unknown token types.
 * A blank type in Monaco's private rendering legend means no styling. */
export function semanticMapping(source: TokenLegend, palette: SemanticPalette) {
  const tokenTypes = source.tokenTypes.slice();
  const aliases = new Map<string, number>(tokenTypes.map((key, i) => [key, i]));
  const names = new Set([...palette.choices.map(item => item.token), '']);
  for (const name of names) if (!aliases.has(name)) {
    aliases.set(name, tokenTypes.length);
    tokenTypes.push(name);
  }
  const legend = { tokenTypes, tokenModifiers: source.tokenModifiers.slice() };
  const positions = new Map(source.tokenModifiers.map((name, i) => [name, i]));
  const candidates = palette.choices.map(rule => {
    let mask = 0;
    for (const modifier of rule.modifiers) {
      const index = positions.get(modifier);
      if (index === undefined) return null;
      mask = (mask | (1 << index)) >>> 0;
    }
    return { ...rule, mask, priority: (rule.explicit ? 10000 : 0) +
      (rule.type === '*' ? 0 : 100) + (rule.language ? 50 : 0) + rule.modifiers.length };
  });
  const memo = new Map<string, number>();
  function style(language: string, index: number, flags: number) {
    const key = language + '/' + index + '/' + flags;
    const found = memo.get(key);
    if (found !== undefined) return found;
    const type = source.tokenTypes[index];
    let best = standard.has(type) ? index : aliases.get('')!;
    let score = -1;
    for (const choice of candidates) {
      if (!choice || choice.priority < score || (choice.type !== '*' && choice.type !== type) ||
          (choice.language && choice.language !== language) || ((choice.mask & flags) >>> 0) !== choice.mask) continue;
      best = aliases.get(choice.token)!;
      score = choice.priority;
    }
    if (memo.size >= 4096) memo.delete(memo.keys().next().value!);
    memo.set(key, best);
    return best;
  }
  return {
    legend,
    convert(values: number[], language: string) {
      const data = new Uint32Array(values);
      for (let i = 3; i < data.length; i += 5) data[i] = style(language, data[i], data[i + 1]);
      return data;
    },
  };
}
