import fs from 'fs';
import path from 'path';
import { fontGlyph, iconName, type IconBundle, type ProductIcons } from '../domain/product-icons';
import type { InstalledExtensionRecord } from '../domain/extension-manifest';
import { fontReader, localIconAsset } from './icon-assets';
import { parseJsonc } from './jsonc';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function readProductIcons(entry: InstalledExtensionRecord): ProductIcons | undefined {
  if (!entry.icons?.length && !entry.productIconThemes?.length) return;
  const defaults: IconBundle = { fonts: [], definitions: [] };
  const result: ProductIcons = { themes: [], defaults };
  let root: string;
  try { root = fs.realpathSync(entry.dir); } catch { return result; }
  const addFont = fontReader(root);

  for (const { name, value } of entry.icons ?? []) {
    if (typeof value === 'string') { defaults.definitions.push([name, value]); continue; }
    const font = addFont(defaults, root, value.fontPath);
    if (font !== undefined) defaults.definitions.push([name, { font, glyph: value.fontCharacter }]);
  }
  for (const theme of entry.productIconThemes ?? []) {
    try {
      if (!theme.id || theme.id.length > 192) continue;
      const file = localIconAsset(root, root, theme.path, 1024 * 1024);
      if (!file) continue;
      const raw = parseJsonc(fs.readFileSync(file, 'utf-8'));
      if (!Array.isArray(raw.fonts)) continue;
      const bundle: IconBundle = { fonts: [], definitions: [] };
      const indices = new Map<string, number>();
      for (const input of raw.fonts.slice(0, 16)) {
        const face = record(input);
        if (!iconName(face.id) || !Array.isArray(face.src)) continue;
        for (const option of face.src.slice(0, 8)) {
          const index = addFont(bundle, path.dirname(file), record(option).path);
          if (index !== undefined) { indices.set(face.id, index); break; }
        }
      }
      const primary = record(raw.fonts[0]).id;
      for (const [name, source] of Object.entries(record(raw.iconDefinitions)).slice(0, 4096)) {
        const def = record(source);
        const glyph = fontGlyph(def.fontCharacter);
        const id = def.fontId ?? primary;
        const font = typeof id === 'string' ? indices.get(id) : undefined;
        if (iconName(name) && glyph && font !== undefined) bundle.definitions.push([name, { font, glyph }]);
      }
      if (bundle.definitions.length) result.themes.push({ id: theme.id, label: theme.label.slice(0, 192), ...bundle });
    } catch { /* An unavailable theme does not hide the other themes. */ }
  }
  return result;
}
