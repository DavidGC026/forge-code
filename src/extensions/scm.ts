import type { ScmAction, ScmSource } from '../../electron/extensions/domain/scm';
import { useStore } from '../store';
import { getLanguageFromPath, type Tab } from '../types';

export async function scmRequest(source: ScmSource, action: ScmAction) {
  const { key, revision } = source;
  const result = await window.electronAPI.ext.scm.request({ ...action, key, revision }).catch(() => null);
  if (!result) return false;
  const { path, original, modified } = result;
  if (!path) return true;
  if (original === undefined || modified === undefined)
    return (await useStore.getState().openFilePath(path)).success;

  const id = 'scm-diff:' + key + ':' + path;
  const name = path.split(/[\\/]/).pop() || path;
  const tab: Tab = {
    id, path, name: name + ' (' + source.label + ')', language: getLanguageFromPath(path),
    isUnsaved: false, content: modified, savedContent: modified,
    gitDiff: { original, modified, relPath: name, provider: source.label,
      staged: false, mode: useStore.getState().gitDiffMode },
  };
  useStore.setState(state => ({
    activeTabId: id, selectedPath: path, selectedKind: 'file',
    openTabs: state.openTabs.some(other => other.id === id)
      ? state.openTabs.map(other => other.id === id ? { ...other, ...tab } : other)
      : [...state.openTabs, tab],
  }));
  return true;
}
