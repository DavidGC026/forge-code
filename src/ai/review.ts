import { useStore } from '../store';
import { documentSyncService } from '../extensions/registry';
import { lspClient } from '../lsp/client';
import type { PendingDiff } from '../types';

function decide(diff: PendingDiff, signal: AbortSignal) {
  return new Promise<boolean>(resolve => {
    const state = useStore.getState();
    if (signal.aborted || state.aiPendingDiff) return resolve(false);
    const answer = (accepted: boolean) => {
      signal.removeEventListener('abort', cancel);
      if (useStore.getState().aiPendingDiff === diff) state.setAIPendingDiff(null, null);
      resolve(accepted && !signal.aborted);
    };
    const cancel = () => answer(false);
    signal.addEventListener('abort', cancel, { once: true });
    state.setAIPendingDiff(diff, answer);
    state.setAIStatus('awaiting_diff', 'Revisa los cambios antes de guardar.');
  });
}

function writable(file: string, before: string | null) {
  const { openTabs, agentWritingPaths } = useStore.getState();
  const tab = openTabs.find(item => item.path === file && !item.gitDiff);
  if (agentWritingPaths.has(file) || tab?.isUnsaved) throw new Error('Hay cambios pendientes en el editor. Se conservaron.');
  if (tab && (tab.notebook || tab.extension || tab.webview || tab.mounted || tab.virtual || tab.imageDataUrl
    || tab.content !== before || tab.savedContent !== before)) throw new Error('La pestaña y el archivo no coinciden. Revisa el archivo antes de continuar.');
  return tab;
}

function mark(file: string, active: boolean) {
  useStore.setState(state => {
    const paths = new Set(state.agentWritingPaths);
    if (active) paths.add(file);
    else paths.delete(file);
    return { agentWritingPaths: paths };
  });
}

/** Only complete tool blocks reach this point. A streamed preview never
 * touches a tab. Once approved, recheck both the open buffer and disk. */
export async function reviewWrite(workspace: string, input: unknown, proposal: unknown, signal: AbortSignal) {
  if (typeof input !== 'string' || !input || typeof proposal !== 'string') throw new Error('Propuesta de archivo incompleta.');
  if (proposal.includes('\0') || proposal.length > 1_500_000 || new TextEncoder().encode(proposal).length > 1_500_000)
    throw new Error('El texto propuesto no es válido o supera los 1,5 MB.');
  const current = () => !signal.aborted && useStore.getState().workspacePath === workspace;
  if (!current()) return;
  const api = window.electronAPI.agent;
  const { path, before } = await api.previewFile(workspace, input);
  if (!current()) return;
  writable(path, before);
  if (before === proposal) return { path, existed: true, bytes: new TextEncoder().encode(before).length };
  const relative = path.startsWith(workspace) ? path.slice(workspace.length).replace(/^[/\\]/, '') : input;
  const accepted = await decide({
    filePath: path, relPath: relative, before: before ?? '', after: proposal, creating: before === null,
  }, signal);
  if (!accepted || !current()) return;
  const tab = writable(path, before);
  mark(path, true);
  try {
    const result = await api.escribirArchivo(workspace, input, proposal, before);
    if (useStore.getState().workspacePath !== workspace) return result;
    if (tab) {
      useStore.setState(state => ({
        openTabs: state.openTabs.map(other => {
          if (other.id !== tab.id || other.path !== path) return other;
          const content = other.isUnsaved || other.content !== before ? other.content : proposal;
          return { ...other, content, savedContent: proposal, isUnsaved: content !== proposal };
        }),
      }));
      const actual = useStore.getState().openTabs.find(entry => entry.id === tab.id && entry.path === path);
      if (actual) {
        documentSyncService.save(path, proposal);
        if (actual.isUnsaved) documentSyncService.change(path, actual.content, true);
        lspClient.changeDocument(path, actual.content);
      }
    }
    void useStore.getState().refreshFileTree();
    return result;
  } finally { mark(path, false); }
}
