import fs from 'fs';
import path from 'path';
import type { ManifestReader } from '../application/ports/manifest-reader';
import type { InstalledExtensionRecord, NormalizedExtensionManifest } from '../domain/extension-manifest';
import { EXTENSION_IDENTIFIER_PATTERN } from '../domain/extension-manifest';
import { readPackageMessages, translateLabels } from './manifest-localization';

export const CONTRIBUTION_SCHEMA = 13;
type Source = { manifest: NormalizedExtensionManifest; labels: Map<string, string> };

/** Installed versions are immutable. Fill in metadata added after a VSIX
 * was installed without rewriting preferences, re-installing the package,
 * or accepting changes to entrypoints, activation events or trust. */
export class InstalledContributions {
  private cache = new Map<string, Source | null>();

  constructor(private root: () => string, private reader: ManifestReader) {}

  private read(entry: InstalledExtensionRecord) {
    const { id, dir, version } = entry;
    if (!EXTENSION_IDENTIFIER_PATTERN.test(id) || !/^[\w.-]+$/.test(version) || /^\.+$/.test(version)) return null;
    try {
      const root = path.resolve(this.root());
      const flat = path.resolve(dir) === path.join(root, id);
      if (!flat && path.resolve(dir) !== path.join(root, id, version)) return null;
      const file = path.join(dir, 'package.json');
      const expected = path.join(fs.realpathSync(root), id, ...(flat ? [] : [version]), 'package.json');
      if (fs.realpathSync(file) !== expected) return null;
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return null;
      const manifest = this.reader.read(fs.readFileSync(file, 'utf-8'));
      return manifest.id === id && manifest.version === version
        ? { manifest, labels: readPackageMessages(dir) } : null;
    } catch { return null; }
  }

  extend(entry: InstalledExtensionRecord): InstalledExtensionRecord {
    const parts = new Set(entry.contributes);
    const key = JSON.stringify([entry.dir, entry.id, entry.version, entry.sha256]);
    if (!this.cache.has(key)) {
      if (this.cache.size >= 512) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, this.read(entry));
    }
    const cached = this.cache.get(key);
    if (!cached) return entry;
    const { manifest: source, labels } = cached;
    // Early inventories kept only contribution names. Recover data for
    // those names without accepting a different entry point or trust policy.
    if (source.main === entry.main && source.browser === entry.browser) {
      const legacy = { ...entry };
      for (const field of ['commands', 'configuration', 'iconThemes', 'grammars', 'languages', 'menus',
        'keybindings', 'themes', 'snippets'] as const) {
        if (parts.has(field) && !entry[field].length) Object.assign(legacy, { [field]: source[field] });
      }
      if (parts.has('configuration')) {
        const languages = new Set(source.configuration.filter(s => s.languageOverridable).map(s => s.key));
        legacy.configuration = legacy.configuration.map(s =>
          languages.has(s.key) ? { ...s, languageOverridable: true } : s);
      }
      if (parts.has('menus') && parts.has('submenus') && !entry.menus.some(item => item.trail) &&
          source.menus.some(item => item.trail)) legacy.menus = source.menus;
      if (parts.has('configurationDefaults') && !Object.keys(entry.configurationDefaults).length)
        legacy.configurationDefaults = source.configurationDefaults;
      entry = legacy;
    }
    const icons = new Map(source.commands.map(cmd => [cmd.command, cmd.icon]));
    const patterns = new Map(source.languages.map(language => [language.id, language.filenamePatterns]));
    return translateLabels({
      ...entry,
      ...(parts.has('commands') && { commands: entry.commands.map(item => {
        const icon = icons.get(item.command);
        return !item.icon && icon ? { ...item, icon } : item;
      }) }),
      ...(parts.has('languages') && { languages: entry.languages.map(item => {
        const filenamePatterns = patterns.get(item.id);
        return !item.filenamePatterns && filenamePatterns ? { ...item, filenamePatterns } : item;
      }) }),
      ...(!entry.taskDefinitions && parts.has('taskDefinitions') && { taskDefinitions: source.taskDefinitions }),
      ...(!entry.problemPatterns && parts.has('problemPatterns') && { problemPatterns: source.problemPatterns }),
      ...(!entry.problemMatchers && parts.has('problemMatchers') && { problemMatchers: source.problemMatchers }),
      ...(!entry.debuggers && parts.has('debuggers') && { debuggers: source.debuggers }),
      ...(!entry.customEditors && parts.has('customEditors') && { customEditors: source.customEditors }),
      ...(!entry.notebooks && parts.has('notebooks') && { notebooks: source.notebooks }),
      ...(!entry.notebookRenderer && parts.has('notebookRenderer') && { notebookRenderer: source.notebookRenderer }),
      ...(!entry.jsonValidation && parts.has('jsonValidation') && { jsonValidation: source.jsonValidation }),
      ...(!entry.authentication && parts.has('authentication') && { authentication: source.authentication }),
      ...(!entry.icons && parts.has('icons') && { icons: source.icons }),
      ...(!entry.productIconThemes && parts.has('productIconThemes') && { productIconThemes: source.productIconThemes }),
      ...(!entry.views && parts.has('views') && { views: source.views }),
      ...(!entry.viewsContainers && parts.has('viewsContainers') && { viewsContainers: source.viewsContainers }),
      ...(!entry.semanticTokenScopes && parts.has('semanticTokenScopes') && { semanticTokenScopes: source.semanticTokenScopes }),
    }, labels);
  }
}
