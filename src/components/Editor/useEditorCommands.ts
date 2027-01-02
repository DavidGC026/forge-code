import { useEffect, type RefObject } from 'react';
import type { editor } from 'monaco-editor';
import { isEditorCommand, type EditorCommandRequest } from '../../../electron/extensions/domain/editor-commands';
import { useStore } from '../../store';

type Current = RefObject<editor.IStandaloneCodeEditor | null>;

/** Gives the keyboard to what the focused group shows. */
async function focusEditor(views: Current) {
  const { openTabs, activeTabId } = useStore.getState();
  const active = openTabs.find(tab => tab.id === activeTabId);
  const panel = active?.webview ?? active?.custom;
  if (panel) return window.electronAPI.ext.webviews.request({ action: 'focus', key: panel.key });
  if (!views.current) return false;
  views.current.focus();
  return true;
}

async function run(request: EditorCommandRequest, views: Current) {
  const { command, owner } = request;
  if (!isEditorCommand(command)) return false;
  const state = useStore.getState();
  if (state.savePrompt || state.aiPendingDiff) return false;
  const instance = views.current;
  switch (command) {
    case 'workbench.action.lockEditorGroup':
    case 'workbench.action.toggleEditorGroupLock':
    case 'workbench.action.unlockEditorGroup': {
      const release = command === 'workbench.action.unlockEditorGroup' ||
        (command === 'workbench.action.toggleEditorGroupLock' && !!state.groupLock);
      if (release && state.groupLock && state.groupLock !== owner) return false;
      useStore.setState({ groupLock: release ? null : state.groupLock || owner });
      break;
    }
    case 'workbench.action.focusFirstEditorGroup':
    case 'workbench.action.focusSecondEditorGroup': {
      const index = command === 'workbench.action.focusFirstEditorGroup' ? 0 : 1;
      if (!state.editorGroups[index]) return false;
      state.focusGroup(index);
      return focusEditor(views);
    }
    case 'workbench.action.focusActiveEditorGroup': return focusEditor(views);
    case 'workbench.action.splitEditor':
    case 'workbench.action.splitEditorRight': return state.splitEditor('row');
    case 'workbench.action.splitEditorDown': return state.splitEditor('column');
    case 'workbench.action.joinAllGroups': state.joinEditorGroups(); break;
    case 'workbench.action.openSettings':
      useStore.setState({ sidebarVisible: true, activeSidebarPanel: 'settings' });
      break;
    case 'workbench.action.quickOpen': state.setQuickOpenOpen(true); break;
    case 'workbench.action.showAllSymbols': state.setQuickOpenOpen(true, 'workspaceSymbols'); break;
    case 'workbench.action.showCommands':
      useStore.setState({ commandPaletteOpen: true, quickOpenOpen: false });
      break;
    case 'editor.showCallHierarchy': state.setQuickOpenOpen(true, 'callHierarchy'); break;
    case 'editor.showTypeHierarchy': state.setQuickOpenOpen(true, 'typeHierarchy'); break;
    default:
      if (!instance || !state.runEditorAction) return false;
      await state.runEditorAction(command === 'workbench.action.gotoSymbol' ? 'editor.action.quickOutline' : command);
  }
  return true;
}

/** Ctrl+\ splits; Ctrl+1 and Ctrl+2 go to each editor. */
function useGroupKeys(views: Current) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      // Ctrl+\ belongs to the shell while a terminal has the keyboard.
      if ((event.target as Element | null)?.closest?.('.xterm, [role="dialog"]')) return;
      const state = useStore.getState();
      if (event.key === '\\' || event.code === 'Backslash') state.splitEditor();
      else if ((event.key === '1' || event.key === '2') && state.editorGroups[Number(event.key) - 1]) {
        state.focusGroup(Number(event.key) - 1);
        void focusEditor(views);
      } else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [views]);
}

export function useEditorCommands(current: Current) {
  useGroupKeys(current);
  useEffect(() => {
    const api = window.electronAPI?.ext;
    if (!api?.onEditorCommand) return;
    const requests = api.onEditorCommand(request => {
      void run(request, current).then(
        ok => api.respondEditorCommand(request.id, ok),
        () => api.respondEditorCommand(request.id, false),
      );
    });
    const host = api.onHostEvent(event => {
      if (event.type === 'state' && event.state.status !== 'running' && useStore.getState().groupLock)
        useStore.setState({ groupLock: null });
    });
    const closed = useStore.subscribe((state, before) => {
      if (state.groupLock && !state.openTabs.length && before.openTabs.length) useStore.setState({ groupLock: null });
    });
    return () => { requests.dispose(); host.dispose(); closed(); };
  }, [current]);
}
