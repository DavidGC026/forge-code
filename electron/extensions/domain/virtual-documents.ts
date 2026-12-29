/** Text resources have their own namespace. Never send a system URL, a
 * drive letter or a privileged application scheme to a content provider. */
const reserved = new Set([
  'file', 'ssh', 'http', 'https', 'ftp', 'ftps', 'ws', 'wss', 'blob', 'data', 'about', 'javascript',
  'mailto', 'tel', 'command', 'untitled', 'vscode', 'vscode-insiders', 'vscode-remote',
  'chrome', 'chrome-extension', 'devtools', 'electron', 'forge',
]);
export const virtualLimits = { providers: 256, documents: 64, characters: 1024 * 1024, total: 8 * 1024 * 1024 };

export function contentScheme(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z_][a-z0-9_+.-]{1,62}$/.test(value) &&
    !reserved.has(value) && !value.startsWith('forge-');
}

export function customResource(uri: string) {
  return /^[a-z_][a-z0-9_+.-]+:/i.test(uri) && !uri.startsWith('ssh://');
}

export function virtualScheme(uri: unknown) {
  if (typeof uri !== 'string' || uri.length > 8192 || /[\u0000-\u0020\u007f\\]/.test(uri)) return;
  const colon = uri.indexOf(':');
  if (colon < 2) return;
  const scheme = uri.slice(0, colon);
  if (contentScheme(scheme)) {
    try {
      if (!/[\0\r\n]/.test(decodeURIComponent(uri))) return scheme;
    } catch { /* invalid escaping */ }
  }
}

export function virtualName(uri: string) {
  const path = uri.slice(uri.indexOf(':') + 1).split(/[?#]/, 1)[0];
  const name = path.split('/').filter(Boolean).pop();
  return name ? decodeURIComponent(name).replace(/[\u0000-\u001f\u007f/\\]/g, ' ').trim().slice(0, 160) || 'Documento'
    : virtualScheme(uri) || 'Documento';
}

export type VirtualUpdate =
  | { action: 'register'; id: number; scheme: string }
  | { action: 'dispose'; id: number }
  | { action: 'change'; id: number; uri: string };
export type VirtualEvent =
  | { action: 'provide'; id: number; ticket: number; uri: string }
  | { action: 'cancel'; id: number; ticket: number };

export type VirtualEditor = { owner: string; key: number; revision: number };
export type VirtualPresentation =
  | VirtualEditor & { action: 'open' | 'change'; content: string; name: string }
  | VirtualEditor & { action: 'close' };
