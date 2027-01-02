import type { editor } from 'monaco-editor';
import { useStore } from '../../store';

type Instance = editor.IStandaloneCodeEditor;

/** The Monaco editors on screen, at most one per group. Commands and
 * extensions act on `current`; edits reach any document which is visible. */
export class EditorViews {
  private readonly items = new Map<number, Instance>();

  set(group: number, instance: Instance) { this.items.set(group, instance); }
  remove(group: number, instance: Instance) { if (this.items.get(group) === instance) this.items.delete(group); }
  get(group: number | undefined) { return group === undefined ? undefined : this.items.get(group); }

  get current(): Instance | null {
    const { editorGroups, focusedGroup } = useStore.getState();
    return this.get(editorGroups[focusedGroup]?.id) ?? null;
  }

  /** An editor whose model is this file, preferring the one in use. */
  showing(file: string, except?: Instance): Instance | undefined {
    return [this.current, ...this.items.values()].find(item => {
      const model = item && item !== except ? item.getModel() : null;
      return !!model && !model.isDisposed() && (model.uri.fsPath === file || model.uri.toString() === file);
    }) ?? undefined;
  }
}
