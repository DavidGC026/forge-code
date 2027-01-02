import type { StateCreator } from 'zustand';
import type { EditorState } from './contract';
import { reconcileGroups } from './utils/editorGroups';

/** Applies the group rules inside the same update, so no subscriber ever
 * sees a document without a group or a group showing a closed document. */
export function withGroups(creator: StateCreator<EditorState>): StateCreator<EditorState> {
  return (set, get, api) => {
    const update: typeof api.setState = (partial: unknown, replace?: boolean) => set(state => {
      const patch = (typeof partial === 'function' ? partial(state) : partial) as Partial<EditorState>;
      const next = replace ? patch as EditorState : { ...state, ...patch };
      if (next.openTabs === state.openTabs && next.activeTabId === state.activeTabId &&
          next.editorGroups === state.editorGroups && next.focusedGroup === state.focusedGroup) return patch as EditorState;
      return { ...patch, ...reconcileGroups(state, next) } as EditorState;
    }, replace as true);
    api.setState = update;
    return creator(update, get, api);
  };
}
