import { ColorThemeKind, kindForTheme, type ThemeKind } from '../../electron/extensions/domain/color-theme.ts';
import type { FileIconAssociations, FileIconTheme, FileGlyph } from '../../electron/extensions/domain/file-icons';
import type { InstalledExtension } from '../types';
import { getLanguageFromPath } from '../types.ts';
import { loadFace } from './productIcons.ts';

export function findIconTheme(extensions: InstalledExtension[], id: string | null): FileIconTheme | null {
  if (!id) return null;
  for (const ext of extensions) {
    if (ext.enabled === false) continue;
    const match = ext.iconThemes?.find(theme => theme.id === id);
    if (match) return match;
  }
  return null;
}

type Selection = Partial<FileIconAssociations>;
type MapKey = { [K in keyof FileIconAssociations]-?: NonNullable<FileIconAssociations[K]> extends Record<string, string> ? K : never }[keyof FileIconAssociations];
type Font = { family: string; dispose(): void };
type FileIcon = string | FileGlyph;
export type IconQuery = { name: string; directory?: boolean; expanded?: boolean; root?: boolean; parent?: string; language?: string };
const own = <T>(map: Record<string, T> | undefined, key: string) =>
  map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;

export function resolveFileIcon(theme: FileIconTheme, query: IconQuery, kind: ThemeKind = ColorThemeKind.Dark): FileIcon | null {
  const layers: Selection[] = [];
  if (theme.highContrast && (kind === ColorThemeKind.HighContrast || kind === ColorThemeKind.HighContrastLight))
    layers.push(theme.highContrast);
  if (theme.light && (kind === ColorThemeKind.Light || kind === ColorThemeKind.HighContrastLight)) layers.push(theme.light);
  layers.push(theme);
  const name = query.name.toLowerCase();
  const ids: string[] = [];
  const named = (key: MapKey, value: string) => {
    const names = query.parent ? [query.parent.toLowerCase() + '/' + value, value] : [value];
    for (const match of names) for (const layer of layers) {
      const id = own(layer[key], match);
      if (id) ids.push(id);
    }
  };
  const fallback = (key: Exclude<keyof FileIconAssociations, MapKey>) => {
    for (const layer of layers) {
      const id = layer[key];
      if (id) ids.push(id);
    }
  };

  if (query.directory || query.root) {
    if (query.root) {
      if (query.expanded) named('rootFolderNamesExpanded', name);
      named('rootFolderNames', name);
      if (query.expanded) fallback('rootFolderExpanded');
      fallback('rootFolder');
    }
    if (query.expanded) named('folderNamesExpanded', name);
    named('folderNames', name);
    if (query.expanded) fallback('folderExpanded');
    fallback('folder');
  } else {
    named('fileNames', name);
    const parts = name.split('.');
    for (let i = 1; i < parts.length; i++) named('fileExtensions', parts.slice(i).join('.'));
    named('languageIds', (query.language || getLanguageFromPath(query.name)).toLowerCase());
    fallback('file');
  }
  for (const id of ids) {
    const icon = own(theme.definitions, id) ?? own(theme.glyphs, id);
    if (icon) return icon;
  }
  return null;
}

type State = { theme?: FileIconTheme; fonts: (Font | null)[]; kind: ThemeKind };
export class FileIcons {
  private state: State = { fonts: [], kind: ColorThemeKind.Dark };
  private listeners = new Set<() => void>();
  private generation = 0;
  private load: typeof loadFace;
  constructor(load = loadFace) { this.load = load; }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;

  async apply(extensions: InstalledExtension[], id: string | null, active: string) {
    const generation = ++this.generation;
    const theme = findIconTheme(extensions, id) ?? undefined;
    const color = extensions.filter(ext => ext.enabled).flatMap(ext => ext.themes).find(theme => theme?.id === active);
    const kind = color ? kindForTheme(color) : ColorThemeKind.Dark;
    let fonts = this.state.fonts;
    if (theme !== this.state.theme) {
      fonts = await Promise.all((theme?.fonts ?? []).map(data => this.load(data).catch(() => null)));
      if (generation !== this.generation) { fonts.forEach(face => face?.dispose()); return; }
      this.state.fonts.forEach(face => face?.dispose());
    }
    this.state = { theme, kind, fonts };
    this.listeners.forEach(listener => listener());
  }
}

export const fileIcons = new FileIcons();
