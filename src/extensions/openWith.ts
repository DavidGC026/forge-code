import { create } from 'zustand';
import type { EditorChoice } from '../../electron/extensions/domain/custom-editors';

type Choice = EditorChoice | 'builtin' | 'cancel';
type Prompt = { file: string; editors: EditorChoice[]; choose(item: Choice): void };
export const useOpenWith = create<{ prompt?: Prompt }>(() => ({}));

function choose(file: string, editors: EditorChoice[]) {
  useOpenWith.getState().prompt?.choose('cancel');
  return new Promise<Choice>(resolve => {
    const prompt: Prompt = {
      file, editors,
      choose(item) {
        if (useOpenWith.getState().prompt !== prompt) return;
        useOpenWith.setState({ prompt: undefined });
        resolve(item);
      },
    };
    useOpenWith.setState({ prompt });
  });
}

export async function openWith(file: string, ask: boolean, live: () => boolean,
  prepare: (selected: EditorChoice | 'builtin') => Promise<boolean>) {
  const api = window.electronAPI?.ext?.webviews;
  if (!api || file.startsWith('ssh://')) return 'builtin';
  const notebooks = window.electronAPI.ext.notebooks;
  const [custom, books] = await Promise.all([
    api.choices(file).catch(() => []), notebooks?.choices(file).catch(() => []) ?? [],
  ]);
  const editors = [...custom, ...books];
  if (!live()) return 'cancel';
  const preferred = editors.filter(editor => editor.priority === 'default');
  if (!ask && preferred.length === 0) return 'builtin';
  const selected = ask || preferred.length > 1 ? await choose(file, editors) : preferred[0];
  if (!live() || selected === 'cancel' || !await prepare(selected) || !live()) return 'cancel';
  if (selected === 'builtin') return selected;
  try {
    if (selected.notebook) {
      const result = await notebooks.open({ file, owner: selected.owner, type: selected.viewType });
      return result.ok ? 'opened' : { error: result.error };
    }
    const ok = await api.open(selected.owner, { file, type: selected.viewType });
    return ok ? 'opened' : 'failed';
  } catch { return 'failed'; }
}
