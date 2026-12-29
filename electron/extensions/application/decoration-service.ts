import { validSpan } from '../domain/diagnostics';
import {
  markOptions, renderOptions, MAX_MARKS, type DecorationChange, type DecorationSnapshot, type MarkGroup, type Mark,
} from '../domain/decorations';

function readMarks(raw: Mark[]): Mark[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_MARKS) return null;
  const items: Mark[] = [];
  for (const value of raw) {
    if (!validSpan(value)) return null;
    const { startLine, startCharacter, endLine, endCharacter } = value;
    const hover = Array.isArray(value.hover) && value.hover.slice(0, 8)
      .filter(text => typeof text === 'string').map(text => text.slice(0, 2048).replace(/!\[/g, '['));
    items.push({ startLine, startCharacter, endLine, endCharacter,
      ...(hover && { hover }), ...(value.render && { render: renderOptions(value.render) }) });
  }
  return items;
}

export class DecorationService {
  private groups = new Map<string, { group: MarkGroup; bytes: number }>();
  private revision = 0;
  private owners = new Set<string>();
  constructor(private version: (uri: string) => number | undefined, private changed: () => void) {}

  begin(owners: string[]) {
    this.owners = new Set(owners);
    this.drop(() => true);
  }
  snapshot(): DecorationSnapshot {
    return { revision: this.revision, groups: [...this.groups.values()].map(item => item.group) };
  }

  release(owner: string) {
    this.owners.delete(owner);
    this.drop(group => group.owner === owner);
  }

  close(uri: string) { this.drop(group => group.uri === uri); }
  private drop(test: (group: MarkGroup) => boolean) {
    const before = this.groups.size;
    for (const [key, { group }] of this.groups) if (test(group)) this.groups.delete(key);
    if (before !== this.groups.size) { this.revision++; this.changed(); }
  }

  update(owner: string, value: DecorationChange): boolean {
    if (!this.owners.has(owner) || !Number.isSafeInteger(value?.id) || value.id <= 0) return false;
    const { id } = value;
    if (value.op === 'dispose') {
      this.drop(group => group.owner === owner && group.id === id);
      return true;
    }
    if (value.op !== 'set') return false;
    const { uri, version } = value;
    if (typeof uri !== 'string' || !Number.isSafeInteger(version) || this.version(uri) !== version) return false;
    const marks = readMarks(value.marks);
    if (!marks) return false;
    if (!marks.length) {
      this.drop(group => group.uri === uri && group.owner === owner && group.id === id);
      return true;
    }
    const key = JSON.stringify([owner, id, uri]);
    const options = markOptions(value.options);
    const group: MarkGroup = { op: 'set', owner, id, uri, version, marks, options, stamp: this.revision + 1 };
    const bytes = Buffer.byteLength(JSON.stringify(group));
    if (bytes > 1024 * 1024) return false;
    let total = bytes, count = marks.length, owned = 1;
    for (const [name, current] of this.groups) {
      if (name === key) continue;
      total += current.bytes;
      count += current.group.marks.length;
      if (current.group.owner === owner) owned++;
    }
    if (count > 16_384 || total > 4 * 1024 * 1024 || owned > 256) return false;
    this.groups.set(key, { group, bytes });
    this.revision++;
    this.changed();
    return true;
  }
}
