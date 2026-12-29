import { Uri } from './primitives';

/** Keep the SSH authority: Uri.fsPath alone intentionally drops it. */
export function resourcePath(uri: Uri): string {
  return uri.scheme === 'file' ? uri.fsPath : `${uri.scheme}://${encodeURIComponent(uri.authority)}${encodeURI(uri.path)}`;
}

export function resourceUri(target: string): Uri {
  const ssh = /^ssh:\/\/([^/]+)(\/.*)$/.exec(target);
  if (ssh) return Uri.from({ scheme: 'ssh', authority: decodeURIComponent(ssh[1]), path: decodeURI(ssh[2]) });
  return /^[a-zA-Z][\w+.-]*:\/\//.test(target) ? Uri.parse(target) : Uri.file(target);
}

/** Menu resources cross as tagged paths. Do not reinterpret ordinary
 * command arguments or recursively rewrite extension-owned objects. */
export function reviveCommandArguments(args: unknown): unknown[] {
  if (!Array.isArray(args)) return [];
  return args.map(value => {
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 1) return value;
    const target = (value as { $forgeResource?: unknown }).$forgeResource;
    return typeof target === 'string' && target && target.length <= 8192 && !target.includes('\0')
      ? resourceUri(target) : value;
  });
}
