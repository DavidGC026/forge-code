import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { isLspObject, nativeFilePath, validRange } from '../contracts/lsp';
import type { ProjectSymbol } from '../extensions/domain/project-symbols';

function inside(root: string, target: string) {
  const suffix = relative(root, target);
  return !!suffix && !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep);
}

export class NativeSymbols {
  private revision = 0;
  private files = new Map<string, string>();

  constructor(private readonly root: string, private readonly current: () => boolean) {}

  async reveal(params: unknown) {
    if (!isLspObject(params) || typeof params.target !== 'string') return null;
    const file = params.target;
    const canonical = this.files.get(file);
    if (!canonical || !this.current()) return null;
    try {
      if (await realpath(file) !== canonical || !(await stat(canonical)).isFile()) return null;
      return this.current() && this.files.get(file) === canonical ? canonical : null;
    } catch { return null; }
  }

  async search(params: unknown, request: (query: string) => Promise<unknown>) {
    if (!isLspObject(params) || typeof params.query !== 'string' || params.query.length > 512) return [];
    const ticket = ++this.revision;
    const valid = () => ticket === this.revision && this.current();
    this.files.clear();
    const result = await request(params.query);
    if (!Array.isArray(result) || !valid()) return [];
    const rows: ProjectSymbol[] = [];
    const paths = new Set<string>();
    for (const item of result.slice(0, 1000)) {
      if (!isLspObject(item) || typeof item.name !== 'string' || !item.name ||
          typeof item.kind !== 'number' || !Number.isInteger(item.kind) || item.kind < 1 || item.kind > 26 ||
          !isLspObject(item.location) || !validRange(item.location.range)) continue;
      const uri = nativeFilePath(item.location.uri);
      if (!uri || !isAbsolute(uri) || !inside(this.root, uri)) continue;
      paths.add(uri);
      const { start, end } = item.location.range;
      rows.push({ name: item.name.slice(0, 512), kind: item.kind - 1, uri,
        detail: typeof item.containerName === 'string' ? item.containerName.slice(0, 1024) : '',
        deprecated: item.deprecated === true || (Array.isArray(item.tags) && item.tags.includes(1)),
        range: { startLine: start.line, startCharacter: start.character, endLine: end.line, endCharacter: end.character },
      });
    }
    const root = await realpath(this.root);
    const files = [...paths].slice(0, 256);
    for (let offset = 0; offset < files.length && valid(); offset += 16) {
      await Promise.all(files.slice(offset, offset + 16).map(async file => {
        try {
          const target = await realpath(file);
          if (inside(root, target) && valid()) this.files.set(file, target);
        } catch { /* file no longer exists */ }
      }));
    }
    return valid() ? rows.filter(row => this.files.has(row.uri)) : [];
  }
}
