import { applyTextEdits, isTextEditPayload, type TextEditPayload } from '../domain/text-edits';
import type { MirroredDocument } from './document-mirror';

type Ports = {
  generation(): number | null;
  read(uri: string): MirroredDocument | null;
  request(uri: string, version: number, reason: number): Promise<unknown>;
  authorize(owner: string, uri: string): Promise<unknown>;
  apply(uri: string, edits: TextEditPayload[], expected: string): Promise<boolean>;
};

/** The save slice remains the only writer. A listener can propose text
 * changes to the original open revision, never a different file. */
export function saveParticipants(ports: Ports) {
  return async (uri: string, version: number, reason: number): Promise<string | null | false> => {
    if (!uri || typeof uri !== 'string' || !Number.isSafeInteger(version) || ![1, 2, 3].includes(reason)) return null;
    const generation = ports.generation();
    const doc = ports.read(uri);
    if (generation === null || !doc || version !== doc.version) return null;
    const current = () => ports.generation() === generation && ports.read(uri)?.version === version;
    const groups = await ports.request(uri, version, reason).catch(() => undefined);
    if (!Array.isArray(groups) || !groups.length || groups.length > 128 || !current()) return null;
    const edits: TextEditPayload[] = [];
    let size = 0;
    const owners = new Set<string>();
    for (const group of groups) {
      if (typeof group?.owner !== 'string' || !group.owner || !Array.isArray(group.edits) ||
          group.edits.length + edits.length > 1024) return null;
      for (const edit of group.edits) {
        if (!isTextEditPayload(edit) || (size += edit.newText.length) > 1024 * 1024) return null;
        const { startLine, startCharacter, endLine, endCharacter, newText } = edit;
        if (![startLine, startCharacter, endLine, endCharacter].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
        edits.push({ startLine, startCharacter, endLine, endCharacter, newText });
      }
      owners.add(group.owner);
    }
    if (!edits.length) return null;
    try { await Promise.all([...owners].map(owner => ports.authorize(owner, uri))); }
    catch { return null; }
    if (!current()) return null;
    const expected = applyTextEdits(doc.content, edits);
    if (!expected.ok || expected.content === doc.content) return null;
    if (!await ports.apply(uri, edits, doc.content) || ports.generation() !== generation) return false;
    const actual = ports.read(uri)?.content;
    if (actual === undefined || actual.replace(/\r\n/g, '\n') !== expected.content.replace(/\r\n/g, '\n')) return false;
    return actual;
  };
}
