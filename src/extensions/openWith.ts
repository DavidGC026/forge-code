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

export async function openWith(file: string, ask: boolean, live: () => boolean) {
  const api = window.electronAPI?.ext?.webviews;
  if (!api || file.startsWith('ssh://')) return 'builtin';
  const editors = await api.choices(file).catch(() => []);
  if (!live()) return 'cancel';
  const preferred = editors.filter(editor => editor.priority === 'default');
  if (!ask && preferred.length === 0) return 'builtin';
  const selected = ask || preferred.length > 1 ? await choose(file, editors) : preferred[0];
  if (!live()) return 'cancel';
  if (typeof selected === 'string') return selected;
  try {
    const ok = await api.open(selected.owner, { file, type: selected.viewType });
    return ok ? 'opened' : 'failed';
  } catch { return 'failed'; }
}
