import path from 'node:path';
import { declaredNonce } from './webview-nonce';
import { fileURLToPath } from 'node:url';
import type { ExtensionFileSystemPort } from './extension-file-system';
import { viewLimits, viewOrigin, viewToken, viewType, type WebOptions } from '../domain/webviews';

const media = new Map(Object.entries({
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.gif': 'image/gif', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
}));

export function webPolicy(scripts: boolean, nonce: string, html = '', token = '') {
  const extra = scripts && viewToken(nonce) ? declaredNonce(html, token) : undefined;
  const sources = scripts && viewToken(nonce)
    ? "'self' 'nonce-" + nonce + "'" + (extra && extra !== nonce ? " 'nonce-" + extra + "'" : '')
    : "'none'";
  return [
    "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-src 'none'",
    "frame-ancestors 'none'", "form-action 'none'", "worker-src 'none'", "connect-src 'self'",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:",
    "script-src " + sources, "script-src-attr 'none'",
  ].join('; ');
}

export function webPath(token: string, value: string) {
  if (!viewToken(token) || typeof value !== 'string' || value.length > 16384 ||
      !value.startsWith(viewOrigin(token) + '/') || /[\\\u0000-\u001f]/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port || url.host !== 'v' + token) return;
    return url.pathname;
  } catch { return; }
}

/** Only local, non-UNC paths. Both the requested path and the final resolved
 * file have to be inside a configured root. This also limits relative CSS
 * resources and module imports without handing out direct file URLs. */
function localPath(input: string) {
  return !!input && path.isAbsolute(input) && !/^[/\\]{2}/.test(input) &&
    !/[\u0000-\u001f\\]/.test(process.platform === 'win32' ? input.replace(/\\/g, '/') : input) &&
    (process.platform !== 'win32' || /^[a-z]:[/\\][^:]*$/i.test(input));
}

function contains(parent: string, file: string) {
  const rel = path.relative(parent, file);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

type Access = {
  fs: Pick<ExtensionFileSystemPort, 'stat' | 'readFile' | 'realpath'>;
  authorise(owner: string, file: string): Promise<string>;
};
export async function webResource(
  access: Access, scope: { owner: string; dir: string; workspace: string; options: WebOptions },
  pathname: string, live: () => boolean,
) {
  if (!live() || !pathname.startsWith('/resource/') || pathname.startsWith('/resource//')) return;
  try {
    const file = fileURLToPath('file://' + pathname.slice('/resource'.length));
    const ext = path.extname(file).toLowerCase();
    const type = media.get(ext);
    if (!localPath(file) || !type || (type === 'text/javascript' && !scope.options.scripts)) return;
    const bases = [scope.dir, scope.workspace].filter(localPath);
    const roots = (scope.options.roots ?? bases).filter(root =>
      localPath(root) && bases.some(base => contains(base, root)) && contains(root, file));
    if (!roots.length) return;
    const { fs } = access;
    const canonical = await Promise.all(bases.map(base => fs.realpath(base)));
    const target = await access.authorise(scope.owner, file);
    if (!live() || !localPath(target) || path.extname(target).toLowerCase() !== ext) return;
    const resolved = await Promise.all(roots.map(root => fs.realpath(root)));
    if (!resolved.some(root => canonical.some(base => contains(base, root)) && contains(root, target))) return;
    const stat = await fs.stat(target);
    if (!live() || stat.type !== 1 || stat.size < 0 || stat.size > viewLimits.file) return;
    const data = await fs.readFile(target);
    if (!live() || data.byteLength > viewLimits.file) return;
    return { data, type };
  } catch { return; }
}

export function webCommand(value: unknown, commands: string[]) {
  if (typeof value !== 'string' || value.length > 16384) return;
  const match = /^command:([\w.:-]+)(?:\?([^#]+))?$/.exec(value);
  if (!match || !viewType(match[1]) || !commands.includes(match[1])) return;
  try {
    const args: unknown = match[2] ? JSON.parse(decodeURIComponent(match[2])) : [];
    if (Array.isArray(args) && args.length <= 32) return { command: match[1], args };
  } catch { return; }
}
