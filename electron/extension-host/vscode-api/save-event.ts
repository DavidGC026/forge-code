import { currentExtension } from '../owner';
import { EventEmitter } from './primitives';
import type { TextDocument } from './text-document';
import { serializeEdit, type TextEdit } from './workspace-edit';
import { isTextEditPayload, type TextEditPayload } from '../../extensions/domain/text-edits';

export const TextDocumentSaveReason = Object.freeze({ Manual: 1, AfterDelay: 2, FocusOut: 3 });
type SaveEvent = {
  readonly document: TextDocument;
  readonly reason: number;
  waitUntil(result: PromiseLike<unknown>): void;
};
type Group = { owner: string; edits: TextEditPayload[] };

/** Collect changes only while listeners are running. A slow promise can
 * miss its deadline, but cannot submit edits to a later save. */
export class SaveEvents {
  private readonly emitter = new EventEmitter<SaveEvent>();
  readonly event = this.emitter.event;
  private readonly saving = new Set<TextDocument>();

  inProgress(document: TextDocument) { return this.saving.has(document); }

  async collect(document: TextDocument, reason: number, timeout = 1200): Promise<Group[]> {
    if (this.saving.has(document)) return [];
    this.saving.add(document);
    const version = document.version;
    const pending: Promise<void>[] = [];
    const groups: Group[] = [];
    let accepting = true, remaining = 1024, bytes = 1024 * 1024;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.emitter.fire(Object.freeze({
        document, reason,
        waitUntil: (value: PromiseLike<unknown>) => {
          const owner = currentExtension();
          if (!accepting || !owner || pending.length >= 64) throw new Error('La solicitud de guardado ya terminó.');
          const result: Group = { owner, edits: [] };
          groups.push(result);
          pending.push(Promise.resolve(value).then(edits => {
            if (!Array.isArray(edits) || !edits.length || edits.length > remaining || !this.saving.has(document)) return;
            const batch = Array.from(edits, (edit: TextEdit) => serializeEdit(edit));
            if (!batch.every(isTextEditPayload)) return;
            const length = batch.reduce((sum, edit) => sum + edit.newText.length, 0);
            if (length > bytes) return;
            remaining -= batch.length;
            bytes -= length;
            result.edits = batch;
          }).catch(() => undefined));
        },
      }));
      accepting = false;
      if (!pending.length) return [];
      await Promise.race([Promise.all(pending), new Promise<void>(resolve => { timer = setTimeout(resolve, timeout); })]);
      return document.isClosed || document.version !== version ? [] : groups.filter(group => group.edits.length > 0);
    } finally {
      clearTimeout(timer);
      this.saving.delete(document);
    }
  }
  dispose() { this.emitter.dispose(); this.saving.clear(); }
}
