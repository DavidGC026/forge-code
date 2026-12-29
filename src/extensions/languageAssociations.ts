import type { InstalledExtension, Tab } from '../types';

type Pattern = { test(value: string): boolean };
type Source = Pick<InstalledExtension, 'enabled' | 'languages' | 'jsonValidation'>;

/** Monaco cannot unregister language ids. Keep file associations separate
 * so disabling a contribution takes effect even while a tab stays open. */
export class LanguageAssociations {
  private patterns: { id: string; length: number; path: boolean; matcher: Pattern }[] = [];
  private jsonFiles = new Set<string>();
  private cache = new Map<string, string | undefined>();
  private files = new Map<string, string>();
  private suffixes = new Map<string, string>();

  sync(sources: readonly Source[], compile: (pattern: string) => Pattern) {
    this.patterns = [];
    this.cache.clear();
    this.files.clear();
    this.jsonFiles.clear();
    this.suffixes.clear();
    for (const source of sources) {
      if (source.enabled === false) continue;
      for (const binding of source.jsonValidation ?? []) {
        if (binding.fileMatch.some(item => item.startsWith('!'))) continue;
        for (const name of binding.fileMatch) {
          if (/^\.[a-zA-Z0-9_.-]+$/.test(name) && this.jsonFiles.size < 1024)
            this.jsonFiles.add(name.toLowerCase());
        }
      }
      for (const contribution of source.languages ?? []) {
        const { id, extensions, filenames } = contribution;
        if (!id || id.length > 256 || /[\s\0]/.test(id)) continue;
        for (const raw of contribution.filenamePatterns ?? []) {
          if (this.patterns.length === 512) break;
          const pattern = raw.toLowerCase().replace(/\\/g, '/');
          try {
            this.patterns.push({ id, length: pattern.length, path: pattern.includes('/'), matcher: compile(pattern) });
          } catch { /* An invalid glob does not invalidate the other associations. */ }
        }
        for (const name of filenames ?? []) this.add(this.files, name, id);
        for (const ext of extensions ?? []) {
          if (ext.length > 1 && ext.startsWith('.')) this.add(this.suffixes, ext, id);
        }
      }
    }
    this.patterns.sort((a, b) => b.length - a.length);
  }

  private add(target: Map<string, string>, name: string, id: string) {
    if (!name || name.length > 512 || /[\\/\0\r\n]/.test(name)) return;
    const key = name.toLowerCase();
    if (!target.has(key)) target.set(key, id);
  }

  language(file: string) {
    if (this.cache.has(file)) return this.cache.get(file);
    const id = this.resolve(file);
    if (this.cache.size >= 2048) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(file, id);
    return id;
  }

  jsonFile(name: string) {
    return this.jsonFiles.has(name.toLowerCase());
  }

  private resolve(file: string) {
    const path = file.toLowerCase().replace(/\\/g, '/').replace(/^ssh:\/\/[^/]+\//, '').replace(/^\//, '');
    const key = path.slice(path.lastIndexOf('/') + 1);
    const exact = this.files.get(key);
    if (exact) return exact;
    for (const pattern of this.patterns) {
      if (pattern.matcher.test(pattern.path ? path : key)) return pattern.id;
    }
    for (let i = key.indexOf('.', Math.max(0, key.length - 512)); i !== -1; i = key.indexOf('.', i + 1)) {
      const id = this.suffixes.get(key.slice(i));
      if (id) return id;
    }
  }
}

export const associations = new LanguageAssociations();

export function refreshTabLanguages(tabs: Tab[], resolve: (path: string) => string): Tab[] {
  let changed = false;
  const next = tabs.map(tab => {
    if (!tab.path || tab.virtual || tab.imageDataUrl || tab.notebook || tab.webview || tab.extension || tab.gitDiff) return tab;
    const language = resolve(tab.mounted ? tab.name : tab.path);
    if (language === tab.language) return tab;
    changed = true;
    return { ...tab, language };
  });
  return changed ? next : tabs;
}
