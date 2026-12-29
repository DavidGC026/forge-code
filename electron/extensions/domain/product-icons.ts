/** Icon ids are data, never CSS class names or font family names. */
export type IconDefault = { name: string; value: string | { fontPath: string; fontCharacter: string } };
export type ProductSymbol = { font: number; glyph: string } | string;
export type IconBundle = { fonts: string[]; definitions: [string, ProductSymbol][] };
export type ProductIconTheme = IconBundle & { id: string; label: string };
export type ProductIcons = { themes: ProductIconTheme[]; defaults: IconBundle };

export function iconName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,95}$/i.test(value);
}

export function fontGlyph(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > 7) return;
  const hex = /^\\([\da-f]{1,6})$/i.exec(raw);
  const code = hex ? parseInt(hex[1], 16) : [...raw].length === 1 ? raw.codePointAt(0) : undefined;
  if (code && code >= 0x21 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) {
    return String.fromCodePoint(code);
  }
}

export function iconDefaults(value: unknown): IconDefault[] {
  const results: IconDefault[] = [];
  if (!value || typeof value !== 'object') return results;
  const entries: { name?: unknown; value?: unknown }[] = Array.isArray(value) ? value.slice(0, 1024) : Object.entries(value).slice(0, 1024)
    .map(([name, raw]) => ({ name, value: (raw as { default?: unknown })?.default }));
  for (const item of entries) {
    if (!iconName(item?.name)) continue;
    const source = item.value;
    if (iconName(source)) results.push({ name: item.name, value: source });
    else {
      const font = source as { fontPath?: unknown; fontCharacter?: unknown } | null;
      const character = fontGlyph(font?.fontCharacter);
      if (character && typeof font?.fontPath === 'string' && font.fontPath.length <= 1024) {
        results.push({ name: item.name, value: { fontPath: font.fontPath, fontCharacter: character } });
      }
    }
  }
  return results;
}
