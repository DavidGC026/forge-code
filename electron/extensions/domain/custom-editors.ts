import { compileWorkspaceGlob } from './glob-matcher';
import { viewTitle, viewType } from './webviews';

export type CustomEditorDeclaration = {
  viewType: string; displayName: string; selector: { filenamePattern: string }[];
  priority: 'default' | 'option';
};
export type EditorChoice = Pick<CustomEditorDeclaration, 'viewType' | 'displayName' | 'priority'> & { owner: string; notebook?: boolean };
export type EditorMode = 'text' | 'readonly';
export type EditorPresentation = { file: string; mode: EditorMode; displayName: string };
export type OpenWith = { type: string; file: string; preserve?: boolean };

export function editorPattern(input: unknown) {
  if (typeof input !== 'string' || input.length > 256 || /[\p{Cc}\p{Cf}]/u.test(input)) return;
  try { compileWorkspaceGlob(input); return input; } catch { return; }
}

export function readCustomEditors(raw: unknown): CustomEditorDeclaration[] {
  const result: CustomEditorDeclaration[] = [];
  if (!Array.isArray(raw)) return result;
  for (const item of raw.slice(0, 32)) {
    const displayName = viewTitle(item?.displayName);
    if (!displayName || !viewType(item?.viewType) || item.viewType === 'default' || !Array.isArray(item.selector) ||
        result.some(entry => entry.viewType === item.viewType)) continue;
    const selector: CustomEditorDeclaration['selector'] = [];
    for (const entry of item.selector.slice(0, 24)) {
      const filenamePattern = editorPattern(entry?.filenamePattern);
      if (filenamePattern) selector.push({ filenamePattern });
    }
    if (selector.length) result.push({
      viewType: item.viewType, displayName, selector, priority: item.priority === 'option' ? 'option' : 'default',
    });
  }
  return result;
}

export function matchesEditor(editor: CustomEditorDeclaration, relative: string) {
  if (!relative || relative.length > 4096) return false;
  const file = relative.split('/').pop() ?? '';
  return editor.selector.some(({ filenamePattern }) => {
    try {
      return compileWorkspaceGlob(filenamePattern.toLowerCase())
        .test((filenamePattern.includes('/') ? relative : file).toLowerCase());
    } catch { return false; }
  });
}
