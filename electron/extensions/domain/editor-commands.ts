/** Only these identifiers may cross from an extension to the workbench.
 * No arbitrary renderer command, arguments, shell text or file paths. */
export const editorCommands = [
  'workbench.action.lockEditorGroup', 'workbench.action.unlockEditorGroup', 'workbench.action.toggleEditorGroupLock',
  'workbench.action.focusActiveEditorGroup', 'workbench.action.focusFirstEditorGroup', 'workbench.action.focusSecondEditorGroup',
  'workbench.action.splitEditor', 'workbench.action.splitEditorRight', 'workbench.action.splitEditorDown',
  'workbench.action.joinAllGroups',
  'workbench.action.quickOpen', 'workbench.action.showCommands', 'workbench.action.openSettings',
  'workbench.action.gotoSymbol', 'workbench.action.showAllSymbols',
  'editor.showCallHierarchy', 'editor.showTypeHierarchy', 'editor.action.revealDefinition',
  'editor.action.goToReferences', 'editor.action.showHover', 'editor.action.triggerSuggest',
] as const;
export type EditorCommand = typeof editorCommands[number];
export type EditorCommandRequest = { id: number; command: EditorCommand; owner: string };
export const isEditorCommand = (value: unknown): value is EditorCommand =>
  typeof value === 'string' && editorCommands.includes(value as EditorCommand);
