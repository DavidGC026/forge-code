import fs from 'fs';
import path from 'path';
import { resolveExtensionPath } from './extension-path';

const signature = new Map([
  ['wOFF', 'woff'], ['wOF2', 'woff2'], ['OTTO', 'otf'], ['\x00\x01\x00\x00', 'ttf'],
]);

/** Read only package-local files. The renderer receives bounded font data,
 * never a CSS source string or an extension-chosen URL or family name. */
export function localIconAsset(root: string, dir: string, relative: unknown, limit: number) {
  if (typeof relative !== 'string' || !relative || relative.length > 1024 || path.isAbsolute(relative) ||
    /^[a-z][\w+.-]*:/i.test(relative)) return;
  const file = resolveExtensionPath(root, path.resolve(dir, relative));
  if (fs.realpathSync(file) !== file) return;
  const stat = fs.statSync(file);
  if (stat.isFile() && stat.size <= limit) return file;
}

export function fontReader(root: string) {
  let remaining = 4 * 1024 * 1024;
  const cached = new Map<string, string>();
  function addFont(bundle: { fonts: string[] }, dir: string, relative: unknown) {
    try {
      const file = localIconAsset(root, dir, relative, 2 * 1024 * 1024);
      if (!file) return;
      let data = cached.get(file);
      if (data) {
        const existing = bundle.fonts.indexOf(data);
        if (existing >= 0) return existing;
      }
      if (bundle.fonts.length >= 16 || remaining <= 0) return;
      if (!data) {
        const bytes = fs.readFileSync(file);
        const kind = signature.get(bytes.toString('latin1', 0, 4));
        if (!kind || bytes.length < 24) return;
        if (kind.startsWith('woff') && bytes.readUInt32BE(16) > 8 * 1024 * 1024) return;
        data = 'data:font/' + kind + ';base64,' + bytes.toString('base64');
      }
      if (data.length > remaining) return;
      cached.set(file, data);
      remaining -= data.length;
      return bundle.fonts.push(data) - 1;
    } catch { return; }
  }

  return addFont;
}
