import { currentExtension } from '../owner';
import { WorkspaceEdit } from './workspace-edit';
import { EventEmitter, Uri } from './primitives';
import type { OwnedEvents } from './owned-events';
import type { FileOperation } from '../../extensions/domain/workspace-glob';

type Will<T> = {
  files: T[];
  waitUntil(pending: PromiseLike<WorkspaceEdit | void>): void;
};
type Rename = { oldUri: Uri; newUri: Uri };

/** Explorer operations are distinct from filesystem watcher changes.
 * A rename carries its two paths and a directory deletion emits once. */
export class WorkspaceFileEvents {
  private readonly creating = new EventEmitter<Will<Uri>>();
  private readonly deleting = new EventEmitter<Will<Uri>>();
  private readonly renaming = new EventEmitter<Will<Rename>>();
  private readonly created = new EventEmitter<{ files: Uri[] }>();
  private readonly deleted = new EventEmitter<{ files: Uri[] }>();
  private readonly renamed = new EventEmitter<{ files: { oldUri: Uri; newUri: Uri }[] }>();

  api(owner: string, events: OwnedEvents) {
    return {
      onWillCreateFiles: events.wrap(owner, this.creating.event),
      onWillRenameFiles: events.wrap(owner, this.renaming.event),
      onWillDeleteFiles: events.wrap(owner, this.deleting.event),
      onDidCreateFiles: events.wrap(owner, this.created.event),
      onDidDeleteFiles: events.wrap(owner, this.deleted.event),
      onDidRenameFiles: events.wrap(owner, this.renamed.event),
    };
  }

  /** Capture the caller during synchronous event delivery. A slow listener
   * cannot hold the Explorer indefinitely or apply a late change. */
  async before(event: FileOperation, apply: (owner: string, edit: WorkspaceEdit) => Promise<boolean>) {
    const uri = Uri.file(event.path);
    const pending: Promise<{ owner: string; edit: WorkspaceEdit } | undefined>[] = [];
    let accepting = true;
    const waitUntil = (value: PromiseLike<WorkspaceEdit | void>) => {
      const owner = currentExtension();
      if (!accepting || !owner || pending.length >= 32) throw new Error('Solicitud de edición fuera del evento.');
      pending.push(Promise.resolve(value).then(edit =>
        edit instanceof WorkspaceEdit ? { owner, edit } : undefined, () => undefined));
    };
    if (event.kind === 'rename') {
      this.renaming.fire({ files: [{ oldUri: uri, newUri: Uri.file(event.target) }], waitUntil });
    } else {
      (event.kind === 'create' ? this.creating : this.deleting).fire({ files: [uri], waitUntil });
    }
    accepting = false;
    if (!pending.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 1200); });
    const results = await Promise.race([Promise.all(pending), deadline]);
    clearTimeout(timer);
    for (const result of results ?? []) {
      if (result) await apply(result.owner, result.edit).catch(() => false);
    }
  }

  accept(event: FileOperation) {
    const uri = Uri.file(event.path);
    if (event.kind === 'rename') {
      this.renamed.fire({ files: [{ oldUri: uri, newUri: Uri.file(event.target) }] });
    } else {
      (event.kind === 'create' ? this.created : this.deleted).fire({ files: [uri] });
    }
  }

  dispose() {
    this.creating.dispose();
    this.renaming.dispose();
    this.deleting.dispose();
    this.created.dispose();
    this.deleted.dispose();
    this.renamed.dispose();
  }
}
