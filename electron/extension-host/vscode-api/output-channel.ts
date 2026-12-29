import type { UiOperation } from '../../extensions/domain/workbench-ui';
import { UI_TEXT_LIMIT } from '../../extensions/domain/workbench-ui';
import { EventEmitter } from './primitives';
import { LogLevel } from './enums';

/** Coalesce synchronous log bursts before they reach the IPC queue. */
export function makeOutputChannel(
  id: number, name: string, log: boolean,
  send: (operation: UiOperation) => void, release: () => void,
) {
  if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new TypeError('Nombre de canal inválido.');
  let disposed = false;
  let pending = '';
  let replace = false;
  let queued = false;
  let clipped = false;
  const changed = new EventEmitter<number>();
  send({ op: 'output.create', id, name });
  function flush() {
    queued = false;
    if (disposed || (!pending && !replace)) return;
    send({ op: 'output.write', id, text: pending, replace, clipped });
    pending = '';
    replace = clipped = false;
  }
  function write(value: string, reset = false) {
    if (disposed) return;
    if (reset) { pending = ''; replace = true; clipped = false; }
    pending += String(value);
    if (pending.length > UI_TEXT_LIMIT) {
      pending = pending.slice(-UI_TEXT_LIMIT);
      clipped = true;
    }
    if (!queued) { queued = true; queueMicrotask(flush); }
  }
  function line(level: string, priority: number) {
    return (message: unknown, ...args: unknown[]) => {
      if (priority < LogLevel.Info) return;
      write('[' + level + '] ' + [message, ...args].map(value => String(value)).join(' ') + '\n');
    };
  }
  return {
    name,
    append: (value: string) => write(value),
    appendLine: (value: string) => write(value + '\n'),
    clear: () => write('', true),
    replace: (value: string) => write(value, true),
    show: (columnOrFocus?: number | boolean, focus?: boolean) => {
      flush();
      if (!disposed) send({ op: 'output.show', id, show: true,
        preserveFocus: typeof columnOrFocus === 'boolean' ? columnOrFocus : !!focus });
    },
    hide: () => {
      if (!disposed) send({ op: 'output.show', id, show: false, preserveFocus: true });
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      pending = '';
      changed.dispose();
      release();
    },
    ...(log && {
      logLevel: LogLevel.Info, onDidChangeLogLevel: changed.event,
      trace: line('trace', LogLevel.Trace), debug: line('debug', LogLevel.Debug),
      info: line('info', LogLevel.Info), warn: line('warn', LogLevel.Warning),
      error: line('error', LogLevel.Error),
    }),
  };
}
