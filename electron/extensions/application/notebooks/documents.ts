import { bookLimits, encodeBook, parseBook, persistentData } from '../../domain/notebook-data';
import type { BookEvent, BookModel, BookResult } from '../../domain/notebook-protocol';
import type { DiskRevision, NotebookStorage } from './storage';

export type BookSession = {
  client: number; model: BookModel; root: string; dir: string; revision: DiskRevision;
  visible: boolean; shown: boolean; queue: Promise<unknown>; cells: number;
  conflict?: { id: number; disk: Buffer | null };
};

export function decoded(answer: unknown) {
  const result = answer as { content: string; transientOutputs?: boolean };
  if (!result?.content) throw new Error('El serializador no pudo leer este cuaderno.');
  const data = parseBook(result.content);
  return { content: encodeBook(data), transientOutputs: result.transientOutputs === true, cells: data.cells.length };
}

export function isDirty(model: BookModel, content: string) {
  if (content === model.saved) return false;
  if (!model.transientOutputs) return true;
  const persistent = (text: string) => encodeBook(persistentData(parseBook(text), { transientOutputs: true }));
  return persistent(content) !== persistent(model.saved);
}

export class BookDocuments {
  private sequence = 0;
  constructor(private storage: NotebookStorage,
    private send: (session: BookSession, query: BookEvent) => Promise<unknown>,
    private changed: (session: BookSession) => void) {}

  async edit(session: BookSession, input: string) {
    const model = session.model;
    if (model.content === input) return;
    const data = parseBook(input);
    const content = encodeBook(data);
    if (content === model.content) return;
    const dirty = isDirty(model, content);
    if (!await this.send(session, { key: model.key, action: 'sync', content, dirty }))
      throw new Error('La extensión rechazó los cambios.');
    session.cells = data.cells.length;
    model.selected = Math.min(model.selected, Math.max(0, session.cells - 1));
    Object.assign(model, { content, dirty });
    this.changed(session);
  }

  async reload(session: BookSession, conflict: number) {
    if (!session.conflict || conflict !== session.conflict.id) throw new Error('El conflicto ya cambió.');
    const { model, root } = session;
    const { key, type, file, owner } = model;
    const revision = await this.storage.read({ root, file, owner });
    const result = decoded(await this.send(session, { key, action: 'load', file, type, bytes: revision.bytes }));
    Object.assign(model, {
      content: result.content, saved: result.content, dirty: false, selected: 0, transientOutputs: result.transientOutputs,
    });
    Object.assign(session, { revision, conflict: undefined, cells: result.cells });
    this.changed(session);
    await this.select(session, 0, session.visible);
  }

  async save(session: BookSession, current: () => boolean, overwrite?: number, fromHost = false): Promise<BookResult> {
    const { model, root, revision, conflict } = session;
    const { key, content, file, owner } = model;
    if (overwrite !== undefined && (!conflict || conflict.id !== overwrite || fromHost))
      throw new Error('El conflicto ya cambió.');
    const expected = overwrite === undefined ? revision.bytes : conflict!.disk;
    const answer = await this.send(session, { key, action: 'serialize' });
    if (!(answer instanceof Uint8Array) || answer.byteLength > bookLimits.raw)
      throw new Error('La extensión no pudo generar el archivo.');
    const bytes = Buffer.from(answer);
    const result = await this.storage.save({ root, file, owner }, revision.target, bytes, expected, current);
    if (!result.saved) {
      session.conflict = { id: ++this.sequence, disk: result.disk };
      return { ok: false, conflict: this.sequence, missing: result.disk === null, error: 'El archivo cambió en disco.' };
    }
    revision.bytes = bytes;
    session.conflict = undefined;
    model.saved = content;
    model.dirty = false;
    this.changed(session);
    if (!fromHost) await this.send(session, { key, action: 'saved' }).catch(() => {});
    return { ok: true, key, content };
  }

  async select(session: BookSession, index: number, visible: boolean) {
    if (!Number.isInteger(index) || index < 0 || index >= Math.max(1, session.cells))
      throw new Error('La celda no existe.');
    const { model } = session;
    if (!await this.send(session, { key: model.key, action: 'select', selected: index, visible }))
      throw new Error('El cuaderno dejó de estar disponible.');
    session.visible = visible;
    if (model.selected !== index) {
      model.selected = index;
      this.changed(session);
    }
  }
}
