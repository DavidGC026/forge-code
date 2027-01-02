import type { BookModel, BookRequest, NotebookSnapshot } from '../../electron/extensions/domain/notebook-protocol';
import { useStore } from '../store';
import { groupShowing, type GroupView } from '../store/utils/editorGroups';
import type { Tab } from '../types';

const idFor = (key: number) => 'notebook:' + key;
const timers = new Map<number, number>();
const drafts = new Map<number, string>();

function cancel(key: number) {
  window.clearTimeout(timers.get(key));
  timers.delete(key);
}

function reconcile(book: BookModel, previous?: Tab): Tab {
  // A delayed acknowledgement must not erase keystrokes made since the
  // last request. The model contains the revision acknowledged by main.
  if (book.editId && drafts.get(book.key) === book.editId) drafts.delete(book.key);
  const pending = previous && drafts.has(book.key);
  return {
    ...previous, id: idFor(book.key), name: book.file.split(/[\\/]/).pop() || book.label, path: book.file,
    notebook: book, language: '', content: pending ? previous.content : book.content, savedContent: book.saved,
    isUnsaved: pending ? previous.content !== book.saved : book.dirty,
  };
}

export async function notebookAction(request: BookRequest) {
  const { key } = request;
  if (request.action === 'edit' || request.action === 'run') request = { ...request, editId: drafts.get(key) };
  if (request.action === 'close') drafts.delete(key);
  if (request.action === 'edit' || request.action === 'run' || request.action === 'close') cancel(key);
  try {
    const result = await window.electronAPI.ext.notebooks.request(request);
    if (!result.ok) throw new Error(result.error);
    return result;
  } catch (error) {
    if (useStore.getState().openTabs.some(tab => tab.notebook?.key === key && tab.notebook.online))
      useStore.setState({ saveError: error instanceof Error ? error.message : 'El cuaderno no está disponible.' });
  }
}

function schedule(tab: Tab) {
  const key = tab.notebook!.key;
  cancel(key);
  drafts.set(key, crypto.randomUUID());
  if (!tab.notebook!.online) return;
  timers.set(key, window.setTimeout(() => {
    const live = useStore.getState().openTabs.find(item => item.id === tab.id);
    if (live?.notebook?.online && drafts.has(key)) {
      void notebookAction({ key, action: 'edit', content: live.content });
    } else cancel(key);
  }, 100));
}

/** Notebooks on screen, with the one in the focused group at the end: the
 * host keeps the last one shown as its active editor. */
function onScreen({ openTabs, editorGroups, focusedGroup }: GroupView & { openTabs: Tab[] }) {
  const shown = editorGroups.map(group => openTabs.find(tab => tab.id === group.active)?.notebook);
  return [...shown.filter((_, index) => index !== focusedGroup), shown[focusedGroup]].filter((book): book is BookModel => !!book);
}

let publish: ((snapshot: NotebookSnapshot) => void) | undefined;

export async function refreshNotebooks() {
  try { publish?.(await window.electronAPI.ext.notebooks.snapshot()); } catch { /* The feed retries on the next change. */ }
}

export function watchNotebooks() {
  const api = window.electronAPI?.ext?.notebooks;
  if (!api) return;
  let active = true, revision = -1, reconciling = false;
  const closing = new Set<number>();
  function close(key: number) {
    if (closing.has(key)) return;
    closing.add(key);
    void notebookAction({ key, action: 'close' }).then(result => { if (!result) closing.delete(key); });
  }

  function accept(snapshot: NotebookSnapshot) {
    if (!active || snapshot.revision < revision) return;
    revision = snapshot.revision;
    const state = useStore.getState();
    const incoming = new Map(snapshot.books.map(book => [book.key, book]));
    for (const key of closing) if (!incoming.has(key)) closing.delete(key);
    let activeTabId = state.activeTabId, reveal = 0;
    const openTabs: Tab[] = [];
    for (const tab of state.openTabs) {
      if (!tab.notebook) { openTabs.push(tab); continue; }
      const model = incoming.get(tab.notebook.key);
      if (!model) { cancel(tab.notebook.key); continue; }
      incoming.delete(model.key);
      if (model.reveal > tab.notebook.reveal && model.reveal > reveal) {
        reveal = model.reveal;
        activeTabId = tab.id;
      }
      const next = tab.notebook.revision === model.revision ? tab : reconcile(model, tab);
      if (model.online && !tab.notebook.online && next.content !== model.content) schedule(next);
      if (model.run) state.cancelAutoSave(tab.id);
      else if (model.online && next.isUnsaved && (tab.notebook.run || next.content !== tab.content))
        queueMicrotask(() => useStore.getState().scheduleAutoSave(tab.id));
      openTabs.push(next);
    }
    for (const model of incoming.values()) {
      if (closing.has(model.key)) continue;
      // An extension may call showNotebookDocument while the file is
      // being edited as text. Preserve the existing buffer and its edits.
      const other = openTabs.find(tab => tab.path === model.file && !tab.gitDiff && !tab.extension);
      if (other) {
        close(model.key);
        if (model.reveal) useStore.setState({ saveError: 'Usa «Abrir con…» para cambiar el editor de ' + other.name + '.' });
        continue;
      }
      const tab = reconcile(model);
      openTabs.push(tab);
      if (!activeTabId || model.reveal > reveal) { activeTabId = tab.id; reveal = model.reveal; }
    }
    if (activeTabId && !openTabs.some(tab => tab.id === activeTabId)) activeTabId = openTabs[openTabs.length - 1]?.id ?? null;
    if (state.activeTabId === activeTabId && state.openTabs.length === openTabs.length &&
        openTabs.every((tab, index) => state.openTabs[index] === tab)) return;
    reconciling = true;
    try { useStore.setState({ openTabs, activeTabId }); } finally { reconciling = false; }
  }

  const stop = useStore.subscribe((state, before) => {
    if (state.workspacePath !== before.workspacePath) {
      drafts.clear();
      for (const key of timers.keys()) cancel(key);
      return;
    }
    if (state.openTabs === before.openTabs && state.editorGroups === before.editorGroups &&
        state.focusedGroup === before.focusedGroup) return;
    const previous = onScreen(before), next = onScreen(state);
    for (const book of previous) {
      if (book.online && !next.some(item => item.key === book.key) && state.openTabs.some(tab => tab.notebook?.key === book.key))
        void notebookAction({ key: book.key, action: 'hide' });
    }
    next.forEach((book, index) => {
      const fresh = !previous.some(item => item.key === book.key);
      const leads = index === next.length - 1 && previous[previous.length - 1]?.key !== book.key;
      if (book.online && (fresh || leads)) void notebookAction({ key: book.key, action: 'show' });
    });
    if (reconciling) return;
    for (const old of before.openTabs) {
      if (!old.notebook) continue;
      const current = state.openTabs.find(tab => tab.id === old.id);
      if (!current) close(old.notebook.key);
      else if (current.content !== old.content) schedule(current);
    }
  });
  const shortcuts = api.onShortcut((key, action) => {
    const state = useStore.getState();
    const tab = state.openTabs.find(item => item.notebook?.key === key);
    const group = tab ? groupShowing(state.editorGroups, tab.id) : -1;
    if (!tab || group < 0) return;
    if (action === 'focus') state.focusGroup(group);
    if (action === 'close') void state.closeTab(tab.id);
    if (action === 'save') void state.saveFile(tab.id);
  });
  publish = accept;
  const listener = api.onChange(accept);
  void api.snapshot().then(accept).catch(() => {});
  return () => {
    active = false;
    if (publish === accept) publish = undefined;
    drafts.clear();
    for (const key of timers.keys()) cancel(key);
    stop();
    listener.dispose();
    shortcuts.dispose();
  };
}
