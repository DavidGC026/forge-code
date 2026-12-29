export type FileIconAssociations = {
  file: string | null;
  folder: string | null;
  folderExpanded: string | null;
  rootFolder: string | null;
  rootFolderExpanded: string | null;
  fileExtensions: Record<string, string>;
  fileNames: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
  rootFolderNames?: Record<string, string>;
  rootFolderNamesExpanded?: Record<string, string>;
  languageIds: Record<string, string>;
};
export type FileGlyph = { font: number; glyph: string; color?: string; size?: number };
export type FileIconTheme = FileIconAssociations & {
  id: string;
  label: string;
  definitions: Record<string, string>;
  fonts?: string[];
  glyphs?: Record<string, FileGlyph>;
  light?: Partial<FileIconAssociations>;
  highContrast?: Partial<FileIconAssociations>;
  hidesExplorerArrows?: boolean;
};
