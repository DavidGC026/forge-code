import fs from 'node:fs';
import path from 'node:path';
import type { NormalizedExtensionManifest } from '../domain/extension-manifest';
import { parseJsonc } from './jsonc';

const maxBundle = 512 * 1024;

/** Bundles are optional. Forge currently reports Spanish to extensions.
 * A missing or damaged translation leaves the package defaults available. */
export function readPackageMessages(directory: string) {
  const labels = new Map<string, string>();
  for (const file of ['package.nls.json', 'package.nls.es.json']) {
    try {
      const target = path.join(directory, file);
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.size > maxBundle || fs.realpathSync(target) !== path.join(fs.realpathSync(directory), file))
        continue;
      const messages = parseJsonc(fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, ''));
      for (const [key, value] of Object.entries(messages)) {
        const text = typeof value === 'object' && value ? (value as { message?: unknown }).message : value;
        if (key.length <= 256 && typeof text === 'string' && text.trim() && text.length <= 16_384)
          labels.set(key, text);
      }
    } catch { /* optional asset */ }
  }
  return labels;
}

/** Only normalized presentation fields can consume translations. Paths,
 * commands, selectors, trust, defaults and activation stay unchanged. */
export function translateLabels<T extends NormalizedExtensionManifest>(entry: T, labels: ReadonlyMap<string, string>): T {
  if (!labels.size) return entry;
  let remaining = 2 * 1024 * 1024;
  const translate = (text: string, max = 256) => {
    if (text.length < 3 || text.length > 258 || !text.startsWith('%') || !text.endsWith('%')) return text;
    const replacement = labels.get(text.slice(1, -1))?.slice(0, max);
    if (!replacement || replacement.length > remaining) return text;
    remaining -= replacement.length;
    return replacement;
  };
  const label = <U extends { label: string }>(item: U) => ({ ...item, label: translate(item.label, 96) });
  const named = <U extends { displayName: string }>(item: U) => ({ ...item, displayName: translate(item.displayName, 192) });
  return {
    ...entry, displayName: translate(entry.displayName), description: translate(entry.description, 4096),
    configuration: entry.configuration.map(item => ({ ...item, description: translate(item.description, 16_384) })),
    menus: entry.menus.map(item => item.trail ? { ...item, trail: item.trail.map(label) } : item),
    commands: entry.commands.map(item => ({
      ...item, title: translate(item.title), category: item.category && translate(item.category),
    })),
    themes: entry.themes.map(item => {
      const localized = label(item);
      return localized.label === item.label ? item : { ...localized, originalLabel: item.originalLabel ?? item.label };
    }),
    iconThemes: entry.iconThemes.map(label),
    ...(entry.productIconThemes && { productIconThemes: entry.productIconThemes.map(label) }),
    ...(entry.views && { views: entry.views.map(item => ({ ...item, name: translate(item.name, 192) })) }),
    ...(entry.viewsContainers && { viewsContainers: entry.viewsContainers.map(item => ({ ...item, title: translate(item.title, 192) })) }),
    ...(entry.authentication && { authentication: entry.authentication.map(label) }),
    ...(entry.debuggers && { debuggers: entry.debuggers.map(label) }),
    ...(entry.customEditors && { customEditors: entry.customEditors.map(named) }),
    ...(entry.notebooks && { notebooks: entry.notebooks.map(named) }),
    ...(entry.notebookRenderer && { notebookRenderer: entry.notebookRenderer.map(named) }),
  };
}

export function localizeManifest(manifest: NormalizedExtensionManifest, directory: string) {
  return translateLabels(manifest, readPackageMessages(directory));
}
