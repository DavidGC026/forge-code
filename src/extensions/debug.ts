import { create } from 'zustand';
import type { DebugChoice, DebugRequest, DebugSnapshot } from '../../electron/extensions/domain/debug';
import { debugLimits, type DebugControl } from '../../electron/extensions/domain/debug-session';
import { useStore } from '../store';
import { contextKeys } from './contextKeys';

type Display = {
  view: DebugSnapshot;
  choice?: DebugChoice;
  position?: { path: string; line: number };
  pending: boolean;
  error?: string;
};
export const useDebug = create<Display>(() => ({
  view: { revision: -1, choices: [], points: [], sessions: [], loading: false, available: false, output: '' }, pending: false,
}));
const get = useDebug.getState;
const set = useDebug.setState;

export async function debugRequest(query: DebugRequest) {
  try {
    const response = await window.electronAPI.ext.debug.request(query);
    if ('session' in query && query.session !== get().view.session?.key) return response;
    if (response === false && !['refresh', 'location', 'variables', 'cancel'].includes(query.action))
      set({ error: 'El depurador no pudo completar la acción.' });
    else if (response !== false) set({ error: undefined });
    return response;
  } catch {
    set({ error: 'Se perdió la conexión con el depurador.' });
    return false;
  }
}

export function debugControl(command: DebugControl) {
  const current = get().view.session;
  if (!current) return Promise.resolve(false as const);
  return debugRequest({ ...command, session: current.key });
}

function showDebugger() {
  useStore.setState({ activeSidebarPanel: 'debug', sidebarVisible: true });
}

export async function startDebugging() {
  const { view, choice, pending } = get();
  if (!view.available || view.sessions.length >= debugLimits.sessions || pending || view.loading) return;
  showDebugger();
  if (!choice) {
    await debugRequest({ action: 'refresh' });
    return;
  }
  set({ pending: true, error: undefined });
  try {
    await debugRequest({ action: 'launch', key: choice.key });
  } finally { set({ pending: false }); }
}

export function toggleBreakpoint(file?: string, line?: number) {
  const state = useStore.getState();
  const tab = state.openTabs.find(item => item.id === state.activeTabId);
  const path = file || tab?.path;
  if (!path || !get().view.available || (!file && (tab?.gitDiff || tab?.extension || tab?.notebook || tab?.webview || tab?.imageDataUrl))) return;
  return debugRequest({ action: 'toggle', path, line: line ?? state.cursorPosition.line });
}

function shortcut(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.isComposing) return;
  const { available, session, preparing } = get().view;
  if (!available) return;
  const key = (event.shiftKey ? 'Shift+' : '') + event.key;
  const paused = session?.phase === 'paused';
  const handler = ({
    F5: !session ? startDebugging : paused && (() => debugControl({ action: 'continue' })),
    F9: () => toggleBreakpoint(),
    F10: paused && (() => debugControl({ action: 'next' })),
    F11: paused && (() => debugControl({ action: 'stepIn' })),
    'Shift+F11': paused && (() => debugControl({ action: 'stepOut' })),
    'Shift+F5': preparing ? () => debugRequest({ action: 'cancel', key: preparing.key })
      : session && (() => debugControl({ action: 'stop' })),
  } as Record<string, false | undefined | (() => unknown)>)[key];
  if (typeof handler !== 'function' || !/^((Shift\+)?F(5|9|10|11))$/.test(key)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) void handler();
}

export function watchDebug() {
  const api = window.electronAPI?.ext?.debug;
  if (!api) return;
  let active = true;
  let position = '';
  let navigation = 0;
  const accept = (view: DebugSnapshot) => {
    const previous = get();
    if (!active || view.revision <= previous.view.revision) return;
    const session = view.session;
    const old = previous.choice;
    const choice = view.choices.find(row => row.owner === old?.owner && row.type === old.type && row.name === old.name)
      ?? view.choices[0];
    set({ view, choice, ...(!view.available && { error: undefined, pending: false }) });
    contextKeys.set('inDebugMode', !!session);
    if (session && !previous.view.sessions.some(row => row.key === session.key)) {
      showDebugger();
      useStore.getState().setBottomTab('debug');
    }
    const frame = session?.frames.find(row => row.id === session.frame);
    const next = session?.phase === 'paused' && frame?.location
      ? JSON.stringify([session.key, session.thread, frame.id, frame.source, frame.line, frame.column]) : '';
    if (position === next) return;
    position = next;
    const identity = ++navigation;
    set({ position: undefined });
    if (!next || !frame || !session) return;
    void api.request({ action: 'location', id: frame.id, session: session.key }).then(target => {
      if (!active || navigation !== identity || typeof target !== 'object' || Array.isArray(target)) return;
      const { path, startLine, startCharacter } = target;
      set({ position: { path, line: startLine + 1 } });
      return useStore.getState().openFilePath(path, {
        line: startLine + 1, column: startCharacter + 1, endLine: startLine + 1, endColumn: startCharacter + 1,
        preserveFocus: true,
      });
    }).catch(() => undefined);
  };
  const watch = api.onChange(accept);
  void api.snapshot().then(accept).catch(() => undefined);
  window.addEventListener('keydown', shortcut, true);
  return () => {
    active = false;
    watch.dispose();
    window.removeEventListener('keydown', shortcut, true);
  };
}
