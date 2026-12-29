import type { TerminalPresentation } from '../../electron/extensions/domain/terminals';
import { terminalSessionManager } from '../services/terminalSessionManager';
import { useStore } from '../store';
import type { TerminalSession } from '../types';

function present(event: TerminalPresentation) {
  const state = useStore.getState();
  if (event.kind === 'reset') {
    for (const item of state.terminalSessions) if (item.extensionId) state.closeTerminalSession(item.id);
    return;
  }
  const { owner, id: ptyId } = event;
  const id = 'extension:' + ptyId;
  const session = state.terminalSessions.find(item => item.id === id);
  if (event.kind === 'add') {
    if (session) return;
    const past = state.terminalSessions.filter(tab => tab.extensionId && !tab.ptyId);
    for (const tab of past.slice(0, -19)) state.closeTerminalSession(tab.id);
    const item: TerminalSession = {
      id, ptyId, extensionId: owner, virtual: event.virtual, label: event.name, agentId: null, pendingCommand: null,
    };
    // Attach even while hidden. The manager replays this stream whenever
    // XTermView mounts, without creating another shell.
    void terminalSessionManager.start(id, {}, ptyId).then(() => {
      terminalSessionManager.subscribeToExit(id, () => useStore.getState().registerTerminalPty(id, null));
    }).catch(() => {
      if (useStore.getState().terminalSessions.some(value => value.id === id)) state.closeTerminalSession(id);
    });
    useStore.setState(current => ({ terminalSessions: [...current.terminalSessions, item] }));
    return;
  }
  if (!session || session.extensionId !== owner) return;
  switch (event.kind) {
    case 'show':
      useStore.setState({
        activeTerminalSessionId: id, activeBottomTab: 'terminal', bottomPanelVisible: true,
        terminalSessions: state.terminalSessions.map(item => item.id === id
          ? { ...item, preserveFocus: event.preserveFocus } : item),
      });
      break;
    case 'hide':
      if (state.activeTerminalSessionId === id && state.activeBottomTab === 'terminal')
        useStore.setState({ bottomPanelVisible: false });
      break;
    case 'rename':
      useStore.setState({ terminalSessions: state.terminalSessions.map(item => item.id === id
        ? { ...item, label: event.name } : item) });
      break;
    case 'remove': state.closeTerminalSession(id); break;
  }
}

export function watchTerminals() {
  const api = window.electronAPI;
  if (!api?.terminalOnSession) return;
  const subscription = api.terminalOnSession(present);
  let last: string | undefined;
  const stop = useStore.subscribe(state => {
    const selected = state.bottomPanelVisible && state.activeBottomTab === 'terminal'
      ? state.terminalSessions.find(item => item.id === state.activeTerminalSessionId) : undefined;
    const next = selected?.extensionId && selected.ptyId || undefined;
    if (next !== last) { last = next; api.terminalActive(next); }
  });
  return () => {
    stop();
    subscription.dispose();
  };
}
