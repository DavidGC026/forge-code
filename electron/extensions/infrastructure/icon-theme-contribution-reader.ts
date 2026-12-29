import fs from 'fs';
import path from 'path';
import type { IconThemeContributionReader } from '../application/ports/contribution-readers';
import type { FileIconTheme, FileGlyph, FileIconAssociations } from '../domain/file-icons';
import type { InstalledExtensionRecord } from '../domain/extension-manifest';
import { fontGlyph } from '../domain/product-icons';
import { fontReader, localIconAsset } from './icon-assets';
import { parseJsonc } from './jsonc';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const string = (value: unknown) => typeof value === 'string' && value.length <= 256 ? value : null;

function stringRecord(value: unknown) {
  const entries: [string, string][] = [];
  for (const [key, raw] of Object.entries(record(value))) {
    const name = string(raw);
    if (key.length <= 256 && name) entries.push([key.toLowerCase(), name]);
    if (entries.length >= 16384) break;
  }
  return Object.fromEntries(entries);
}

function associations(raw: Record<string, unknown>): FileIconAssociations {
  return {
    file: string(raw.file), folder: string(raw.folder), folderExpanded: string(raw.folderExpanded),
    rootFolder: string(raw.rootFolder), rootFolderExpanded: string(raw.rootFolderExpanded),
    fileExtensions: stringRecord(raw.fileExtensions), fileNames: stringRecord(raw.fileNames),
    folderNames: stringRecord(raw.folderNames), folderNamesExpanded: stringRecord(raw.folderNamesExpanded),
    rootFolderNames: stringRecord(raw.rootFolderNames), rootFolderNamesExpanded: stringRecord(raw.rootFolderNamesExpanded),
    languageIds: stringRecord(raw.languageIds),
  };
}

const formats = new Map([['.png', 'png'], ['.gif', 'gif'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.webp', 'webp']]);
function image(root: string, dir: string, relative: string) {
  const file = localIconAsset(root, dir, relative, 32 * 1024);
  if (!file) return;
  const ext = path.extname(file).toLowerCase();
  if (ext === '.svg') return 'data:image/svg+xml;utf8,' + encodeURIComponent(fs.readFileSync(file, 'utf8'));
  const mime = formats.get(ext);
  if (mime) return 'data:image/' + mime + ';base64,' + fs.readFileSync(file).toString('base64');
}

function size(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,3}%$/.test(value)) return;
  return Math.min(180, Math.max(50, parseInt(value, 10)));
}

export class FileIconThemeContributionReader implements IconThemeContributionReader {
  read(extension: InstalledExtensionRecord): FileIconTheme[] {
    if (!extension.iconThemes.length) return [];
    let root: string;
    try { root = fs.realpathSync(extension.dir); } catch { return []; }
    const addFont = fontReader(root);
    let remaining = 12 * 1024 * 1024;
    return extension.iconThemes.slice(0, 32).flatMap(theme => {
      try {
        const file = localIconAsset(root, root, theme.path, 2 * 1024 * 1024);
        if (!file) return [];
        const dir = path.dirname(file);
        const raw = parseJsonc(fs.readFileSync(file, 'utf8'));
        const fonts: string[] = [];
        const faces = new Map<string, { font: number; size?: number }>();
        const sources = Array.isArray(raw.fonts) ? raw.fonts : [];
        const primary = record(sources[0]).id;
        for (const input of sources.slice(0, 16)) {
          const face = record(input);
          if (typeof face.id !== 'string' || !Array.isArray(face.src)) continue;
          for (const option of face.src.slice(0, 8)) {
            const index = addFont({ fonts }, dir, record(option).path);
            if (index === undefined) continue;
            faces.set(face.id, { font: index, size: size(face.size) });
            break;
          }
        }
        const definitions: [string, string][] = [];
        const glyphs: [string, FileGlyph][] = [];
        for (const [id, value] of Object.entries(record(raw.iconDefinitions)).slice(0, 8192)) {
          if (!id || id.length > 256) continue;
          const def = record(value);
          if (typeof def.iconPath === 'string' && remaining > 0) {
            try {
              const data = image(root, dir, def.iconPath);
              if (data && data.length <= remaining) {
                definitions.push([id, data]);
                remaining -= data.length;
                continue;
              }
            } catch { /* Keep the rest of the theme if one asset is absent. */ }
          }
          const character = fontGlyph(def.fontCharacter);
          const fontId = def.fontId ?? primary;
          const face = typeof fontId === 'string' ? faces.get(fontId) : undefined;
          if (!character || !face) continue;
          const color = typeof def.fontColor === 'string' && /^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(def.fontColor)
            ? def.fontColor : undefined;
          glyphs.push([id, { font: face.font, glyph: character, size: size(def.fontSize) ?? face.size, color }]);
        }
        return [{
          id: theme.id, label: theme.label, definitions: Object.fromEntries(definitions), ...associations(raw),
          ...(glyphs.length && { fonts, glyphs: Object.fromEntries(glyphs) }),
          ...(!!raw.light && { light: associations(record(raw.light)) }),
          ...(!!raw.highContrast && { highContrast: associations(record(raw.highContrast)) }),
          hidesExplorerArrows: raw.hidesExplorerArrows === true,
        }];
      } catch { return []; }
    });
  }
}
