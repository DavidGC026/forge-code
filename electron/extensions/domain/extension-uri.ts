export type UriRegistration = { id: number; register: boolean };
export type UriDelivery = { id: number; value: string };
export type ExtensionLink = { kind: 'extension'; owner: string; value: string };
export type ExternalLink = ExtensionLink | { kind: 'https'; origin: string; value: string };

/** Never pass an arbitrary protocol, command, credentials, or an ambiguous
 * authority through to the OS. Keep query and fragment out of notifications. */
export function parseExternalLink(value: unknown): ExternalLink | null {
  if (typeof value !== 'string' || value.length > 16384 || /[\s\u0000-\u001f\u007f\\]/.test(value)) return null;
  const match = /^(forge|https):\/\/([^/?#]+)([^?#]*)/i.exec(value);
  if (!match || match[2].includes('@')) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.protocol === 'https:' && url.hostname)
      return { kind: 'https', origin: url.origin, value: url.href };
    const owner = match[2].toLowerCase();
    if (owner.length > 256 || !/^[a-z0-9][\w-]*\.[a-z0-9][\w-]*$/.test(owner)) return null;
    const path = decodeURIComponent(match[3]);
    if (/[\u0000-\u001f\u007f\\]/.test(path)) return null;
    return { kind: 'extension', owner, value: 'forge://' + owner + value.slice(match[1].length + 3 + match[2].length) };
  } catch { return null; }
}
