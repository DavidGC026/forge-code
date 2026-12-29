import { contextKeys } from './contextKeys';
import { create } from 'zustand';
import type { UiAction, UiReply, UiState } from '../../electron/extensions/domain/workbench-ui';
import { useStore } from '../store';

type ExtensionUiStore = UiState & {
  selected?: number;
  lastReveal: number;
  select: (key: number) => void;
};

export const useExtensionUi = create<ExtensionUiStore>(set => ({
  version: 1, revision: -1, channels: [], status: [], prompts: [], progress: [], lastReveal: -1,
  select: selected => set({ selected }),
}));

export async function submit(action: UiAction): Promise<UiReply> {
  try {
    const result = await window.electronAPI.ext.ui.act(action);
    // A callback can request a second prompt immediately. Remove the answered
    // one now so a second click cannot target the same question again.
    if (result.ok && action.action !== 'quick' && action.action !== 'validate' && action.action !== 'focus') {
      useExtensionUi.setState(s => ({ prompts: s.prompts.filter(p => p.key !== action.key) }));
    }
    return result;
  } catch {
    return { ok: false, message: 'No se pudo contactar con la extensión.' };
  }
}

function accept(state: UiState) {
  const previous = useExtensionUi.getState();
  if (state.version !== 1 || state.revision <= previous.revision) return;
  if (previous.context || state.context) contextKeys.replaceExtensions(state.context ?? []);
  let { selected, lastReveal } = previous;
  const { reveal, channels } = state;
  if (reveal && reveal.revision > lastReveal) {
    lastReveal = reveal.revision;
    const layout = useStore.getState();
    if (reveal.show) {
      selected = reveal.key;
      layout.setBottomTab('output');
      if (!reveal.preserveFocus && !state.prompts.length) {
        requestAnimationFrame(() => document.getElementById('extension-output')?.focus());
      }
    } else if (selected === reveal.key && layout.activeBottomTab === 'output' && layout.bottomPanelVisible) {
      layout.togglePanel();
    }
  }
  if (!channels.some(channel => channel.key === selected)) selected = channels[0]?.key;
  useExtensionUi.setState({ ...state, context: state.context, selected, lastReveal });
}

export function watchExtensionUi() {
  const api = window.electronAPI?.ext?.ui;
  if (!api) return;
  let active = true;
  const subscription = api.onChange(accept);
  void api.snapshot().then(state => { if (active) accept(state); }).catch(() => undefined);
  return () => { active = false; subscription.dispose(); };
}
