import { viewOrigin, viewToken } from '../domain/webviews';

/** VS Code extensions commonly create their own nonce. Accept a single,
 * restrictive policy in the initial head tied to this panel's random origin.
 * Never infer a grant from a script, rendered body, comment or pasted HTML. */
export function declaredNonce(html: string, token: string) {
  if (!viewToken(token)) return;
  let rest = html.slice(0, 8192).trimStart();
  const take = (pattern: RegExp) => {
    const value = pattern.exec(rest);
    if (value) rest = rest.slice(value[0].length).trimStart();
    return value;
  };
  take(/^<!doctype\s+html\s*>/i);
  take(/^<html(?:\s+lang\s*=\s*"[A-Za-z0-9_-]+")?\s*>/i);
  if (!take(/^<head\s*>/i)) return;
  for (let i = 0; i < 12; i++) {
    if (take(/^<meta\s+charset\s*=\s*(?:"utf-8"|utf-8)\s*\/?>/i)) continue;
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->', 4);
      if (end < 0 || /[<>]|--/.test(rest.slice(4, end))) return;
      rest = rest.slice(end + 3).trimStart();
      continue;
    }
    const match = take(/^<meta\s+http-equiv\s*=\s*"content-security-policy"\s+content\s*=\s*"([^"<>&]{1,4096})"\s*\/?>/i);
    if (!match) return;
    const directives = match[1].split(';').map(s => s.trim().split(/\s+/));
    if (!directives.some(parts => parts.length === 2 && parts[0] === 'default-src' && parts[1] === "'none'") ||
        !directives.some(parts => parts.includes(viewOrigin(token)))) return;
    const script = directives.filter(parts => /^script-src(?:-elem)?$/i.test(parts[0]));
    if (script.length !== 1 || script[0].length !== 2) return;
    return /^'nonce-([a-zA-Z0-9+/_-]{22,128}={0,2})'$/.exec(script[0][1])?.[1];
  }
}
