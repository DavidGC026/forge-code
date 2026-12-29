/** Path operations used by the runtime for ownership and extension URIs.
 * The real package and its symlinks are checked separately in main. */
function normalize(value: string) {
  const parts: string[] = [];
  for (const part of value.replace(/\\/g, '/').split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return '/' + parts.join('/');
}

export const join = (...segments: string[]) => normalize(segments.join('/'));
function resolve(...segments: string[]) {
  let current = '';
  for (const segment of segments) {
    if (/^(?:[\\/]|[a-z]:[\\/])/i.test(segment)) current = '';
    current += '/' + segment;
  }
  return normalize(current);
}
function extname(value: string) {
  return /[^/](\.[^./]*)$/.exec(value)?.[1] ?? '';
}
export default { join, resolve, extname, sep: '/', posix: { normalize } };
