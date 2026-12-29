import type { editor } from 'monaco-editor';

export function changedLines(changes: editor.ILineChange[] | null) {
  if (!changes) return null;
  let added = 0;
  let removed = 0;
  for (const change of changes) {
    if (change.modifiedEndLineNumber) added += change.modifiedEndLineNumber - change.modifiedStartLineNumber + 1;
    if (change.originalEndLineNumber) removed += change.originalEndLineNumber - change.originalStartLineNumber + 1;
  }
  return { added, removed };
}

/** The two anonymous models belong to this diff. Detach both before React
 * tears down the widget so Monaco never observes a disposed input. */
export function releaseComparison(diff: Pick<editor.IStandaloneDiffEditor, 'getModel' | 'setModel'> | null) {
  const models = diff?.getModel();
  if (!diff || !models) return;
  diff.setModel(null);
  models.original.dispose();
  models.modified.dispose();
}
