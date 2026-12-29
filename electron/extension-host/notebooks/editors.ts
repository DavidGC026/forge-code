import { EventEmitter } from '../vscode-api/primitives';
import { NotebookRange } from '../vscode-api/notebook-types';
import { OwnedEvents } from '../vscode-api/owned-events';
import type { FeaturePorts } from '../feature-ports';
import type { HostNotebook } from '../notebook-registry';
import type { BookResult } from '../../extensions/domain/notebook-protocol';

type Entry = { key: number; owner: string; notebook: HostNotebook };

export class NotebookEditor {
  readonly viewColumn = 1;
  private current = new NotebookRange(0, 0);
  constructor(readonly notebook: HostNotebook, private reveal: (index: number) => void) {}
  get selection() { return this.current; }
  set selection(range: NotebookRange) { this.revealRange(range); }
  get selections() { return [this.selection]; }
  set selections(ranges: NotebookRange[]) { if (ranges?.length) this.revealRange(ranges[0]); }
  get visibleRanges() { return [new NotebookRange(0, this.notebook.cellCount)]; }
  revealRange(range: NotebookRange) {
    if (!this.notebook.isClosed && range instanceof NotebookRange && range.start < this.notebook.cellCount)
      this.reveal(range.start);
  }
  select(index: number) {
    const selected = Math.min(this.notebook.cellCount, Math.max(0, index));
    const end = Math.min(selected + 1, this.notebook.cellCount);
    if (this.current.start === selected && this.current.end === end) return false;
    this.current = new NotebookRange(selected, end);
    return true;
  }
}

export class NotebookEditors {
  private all = new Map<number, NotebookEditor>();
  private events = new OwnedEvents();
  private focus = new EventEmitter<NotebookEditor | undefined>();
  private changed = new EventEmitter<NotebookEditor[]>();
  private selected = new EventEmitter<{ notebookEditor: NotebookEditor; selections: NotebookRange[] }>();
  active?: NotebookEditor;
  constructor(private ports: FeaturePorts, private find: (book: HostNotebook) => Entry | undefined) {}
  get visible() { return this.active ? [this.active] : []; }

  api(owner: string) {
    return {
      onDidChangeActiveNotebookEditor: this.events.wrap(owner, this.focus.event),
      onDidChangeVisibleNotebookEditors: this.events.wrap(owner, this.changed.event),
      onDidChangeNotebookEditorSelection: this.events.wrap(owner, this.selected.event),
      showNotebookDocument: async (notebook: HostNotebook, options?: { preserveFocus?: boolean; selections?: NotebookRange[] }) => {
        const entry = this.find(notebook);
        if (!entry || entry.owner !== owner) throw new Error('No se encontró el cuaderno de esta extensión.');
        const prefer = options?.preserveFocus === true;
        const result = await this.ports.send(owner, 'notebooks', { action: 'show', key: entry.key, preserve: prefer }) as BookResult;
        if (!result?.ok || notebook.isClosed) throw new Error('No se pudo mostrar el cuaderno.');
        const editor = this.get(entry);
        if (options?.selections) editor.selections = options.selections;
        return editor;
      },
    };
  }

  get(entry: Entry) {
    let editor = this.all.get(entry.key);
    if (!editor) {
      editor = new NotebookEditor(entry.notebook, index => {
        void this.ports.send(entry.owner, 'notebooks', { action: 'select', key: entry.key, index }).catch(() => {});
      });
      this.all.set(entry.key, editor);
    }
    return editor;
  }

  select(entry: Entry, index: number, visible: boolean) {
    const editor = this.get(entry);
    const previous = this.active;
    if (visible) this.active = editor;
    else if (this.active === editor) this.active = undefined;
    if (previous !== this.active) {
      this.focus.fire(this.active);
      this.changed.fire(this.visible);
    }
    if (editor.select(index)) this.selected.fire({ notebookEditor: editor, selections: editor.selections });
  }

  close(entry: Entry) {
    if (this.active?.notebook === entry.notebook) this.select(entry, 0, false);
    this.all.delete(entry.key);
  }

  release(owner?: string) { this.events.release(owner); }
}
