import { useEffect, type RefObject } from 'react';
import type { editor } from 'monaco-editor';
import { isEditorCommand, type EditorCommandRequest } from '../../../electron/extensions/domain/editor-commands';
import { useStore } from '../../store';

async function run(request: EditorCommandRequest, instance: editor.IStandaloneCodeEditor | null) {
  const { command, owner } = request;
  if (!isEditorCommand(command)) return false;
  const state = useStore.getState();
  if (state.savePrompt || state.aiPendingDiff) return false;
  const active = state.openTabs.find(tab => tab.id === state.activeTabId);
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
    case 'workbench.action.focusActiveEditorGroup': {
      const panel = active?.webview ?? active?.custom;
      if (panel) return window.electronAPI.ext.webviews.request({ action: 'focus', key: panel.key });
      if (!instance) return false;
      instance.focus();
      break;
    }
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

export function useEditorCommands(current: RefObject<editor.IStandaloneCodeEditor | null>) {
  useEffect(() => {
    const api = window.electronAPI?.ext;
    if (!api?.onEditorCommand) return;
    const requests = api.onEditorCommand(request => {
      void run(request, current.current).then(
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
