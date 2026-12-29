import { EventEmitter } from './primitives';
import { ThemeIcon } from './status-bar';
import {
  UI_INPUT_LIMIT, UI_PICK_LIMIT, type QuickButton, type QuickState, type UiHostEvent,
  type InputRequest, type PickRequest, type UiOperation,
} from '../../extensions/domain/workbench-ui';

export const QuickInputButtons = Object.freeze({
  Back: Object.freeze({ iconPath: new ThemeIcon('arrow-left'), tooltip: 'Atrás' }),
});

type Button = { iconPath: unknown; tooltip?: string };
type Item = {
  label: string; description?: string; detail?: string; kind?: number; alwaysShow?: boolean;
  buttons?: readonly Button[];
};
type Input = {
  title?: string; step?: number; totalSteps?: number; enabled: boolean; busy: boolean;
  ignoreFocusOut: boolean; value: string; placeholder?: string; buttons: readonly Button[];
  prompt?: string; password: boolean; valueSelection?: readonly [number, number];
  validationMessage?: string | { message: string; severity: number };
  items: readonly Item[]; selectedItems: readonly Item[]; activeItems: readonly Item[];
  canSelectMany: boolean; matchOnDescription: boolean; matchOnDetail: boolean; keepScrollPosition?: boolean;
};
type Ports = {
  request: (message: UiOperation) => Promise<unknown>;
  focus: (hide: () => void) => void;
  blur: (hide: () => void) => void;
  release: () => void;
  warn: (reason: string) => void;
};

function button(input: Button): QuickButton {
  const name = input.iconPath instanceof ThemeIcon ? input.iconPath.id : '';
  const icon = /^[a-zA-Z0-9_-]{1,80}$/.test(name) ? name : 'more';
  return { icon, title: input.tooltip || (icon === 'more' ? 'Acción' : icon) };
}

function indices(options: Input, selected: readonly Item[]) {
  const index = new Map(options.items.map((item, i) => [item, i]));
  return selected.flatMap(item => {
    const pos = index.get(item);
    return pos === undefined || item.kind === -1 ? [] : [pos];
  });
}

function serialize(type: 'input' | 'pick', model: Input, stamp: number, revision: number,
  valueRevision: number): InputRequest | PickRequest {
  const { title, placeholder, validationMessage: hint, value } = model;
  const quick: QuickState = {
    stamp, revision, valueRevision, value, buttons: model.buttons.map(button),
    busy: model.busy, enabled: model.enabled, step: model.step, totalSteps: model.totalSteps,
    ignoreFocusOut: model.ignoreFocusOut,
  };
  if (type === 'input') {
    if (hint) quick.validation = typeof hint === 'string' ? { message: hint, severity: 3 }
      : { message: hint.message, severity: hint.severity };
    const range = model.valueSelection;
    return { type, title, placeholder, value, prompt: model.prompt, password: model.password, validate: false,
      selection: range && [range[0], range[1]], quick };
  }
  quick.active = indices(model, model.activeItems)[0];
  quick.selected = indices(model, model.selectedItems).slice(0, model.canSelectMany ? UI_PICK_LIMIT : 1);
  quick.keepScrollPosition = model.keepScrollPosition;
  return { type, title, placeholder, quick, many: model.canSelectMany, description: model.matchOnDescription,
    detail: model.matchOnDetail, trackFocus: true, items: model.items.map(item => ({
      label: item.label, description: item.description, detail: item.detail, separator: item.kind === -1,
      alwaysShow: item.alwaysShow, buttons: item.buttons?.map(button),
    })) };
}

/** Keep arbitrary metadata, button identities and listeners inside the host.
 * A show/hide cycle has its own key in main, even when the object is reused. */
export function createQuickInput(type: 'input' | 'pick', id: number, ports: Ports) {
  const model: Input = {
    enabled: true, busy: false, ignoreFocusOut: false, value: '', buttons: [], password: false,
    items: [], selectedItems: [], activeItems: [], canSelectMany: false,
    matchOnDescription: false, matchOnDetail: false,
  };
  const hidden = new EventEmitter<void>();
  const accepted = new EventEmitter<void>();
  const changed = new EventEmitter<string>();
  const triggered = new EventEmitter<Button>();
  const itemTriggered = new EventEmitter<{ item: Item; button: Button }>();
  const active = new EventEmitter<readonly Item[]>();
  const selected = new EventEmitter<readonly Item[]>();
  let disposed = false, visible = false, queued = false;
  let epoch = 0, stamp = 0, revision = 0, valueRevision = 1;

  function hide() {
    if (!visible) return;
    visible = false;
    epoch++;
    ports.blur(hide);
    void ports.request({ op: 'dispose', id }).catch(() => undefined);
    hidden.fire();
  }
  function publish(first: boolean) {
    const instance = epoch;
    const fail = () => {
      if (!visible || instance !== epoch) return;
      ports.warn('No se pudo mostrar el control de la extensión.');
      hide();
    };
    try {
      const question = serialize(type, model, stamp, ++revision, valueRevision);
      if (first) {
        void ports.request({ op: 'question', id, question }).then(() => {
          if (visible && instance === epoch) hide();
        }, fail);
      } else {
        void ports.request({ op: 'quick.update', id, question }).then(ok => { if (ok === false) fail(); }, fail);
      }
    } catch { fail(); }
  }
  function refresh() {
    if (!visible || queued) return;
    queued = true;
    const instance = epoch;
    queueMicrotask(() => {
      queued = false;
      if (visible && epoch === instance) publish(false);
    });
  }
  function show() {
    if (disposed || visible) return;
    ports.focus(hide);
    if (disposed) return;
    visible = true;
    queued = false;
    epoch++;
    stamp++;
    publish(true);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    hide();
    ports.release();
    for (const e of [hidden, accepted, changed, triggered, itemTriggered, active, selected]) e.dispose();
  }
  function select(field: 'activeItems' | 'selectedItems', next: readonly Item[]) {
    const prior = model[field];
    if (prior.length === next.length && prior.every((item, i) => item === next[i])) return;
    model[field] = next;
    (field === 'activeItems' ? active : selected).fire(next);
  }
  function accept(event: UiHostEvent) {
    if (!visible || event.event !== 'quick' || !model.enabled) return false;
    const { change } = event;
    if (change.kind === 'value') {
      if (change.value !== model.value) {
        model.value = change.value;
        changed.fire(model.value);
      }
      return true;
    }
    if (event.stamp !== stamp) return false;
    if (change.kind === 'button') {
      if (change.item === undefined) {
        const target = model.buttons[change.button];
        if (!target) return false;
        triggered.fire(target);
      } else {
        const item = model.items[change.item];
        const target = item?.buttons?.[change.button];
        if (!target) return false;
        itemTriggered.fire({ item, button: target });
      }
    } else if (change.kind === 'active') {
      select('activeItems', change.index === undefined ? [] : [model.items[change.index]]);
    } else {
      if (type === 'input') {
        const hint = model.validationMessage;
        if (hint && (typeof hint === 'string' || (hint.message && hint.severity === 3))) return false;
      } else {
        const next = change.indices.map(index => model.items[index]);
        if (next.some(item => !item || item.kind === -1)) return false;
        select('selectedItems', next);
      }
      if (visible && change.kind === 'accept') accepted.fire();
    }
    return true;
  }
  const target = Object.assign(model, {
    show, hide, dispose, onDidHide: hidden.event, onDidChangeValue: changed.event,
    onDidAccept: accepted.event, onDidTriggerButton: triggered.event,
    onDidTriggerItemButton: itemTriggered.event, onDidChangeActive: active.event, onDidChangeSelection: selected.event,
  });
  const api = new Proxy(target, {
    set(_target, key, value) {
      if (disposed) return true;
      if (key === 'value' && (typeof value !== 'string' || value.length > UI_INPUT_LIMIT))
        throw new RangeError('El valor del control no es válido.');
      if (key === 'items' && (!Array.isArray(value) || value.length > UI_PICK_LIMIT))
        throw new RangeError('Demasiadas opciones.');
      if (key === 'activeItems' || key === 'selectedItems') {
        const current = new Set(model.items);
        const list = (value as readonly Item[]).filter(item => current.has(item) && item.kind !== -1);
        select(key, key === 'activeItems' || !model.canSelectMany ? list.slice(0, 1) : list);
      } else {
        if (key === 'value' && value === model.value) return true;
        Reflect.set(target, key, value);
        if (key === 'items' || key === 'buttons' || key === 'canSelectMany') stamp++;
        if (key === 'items') {
          const current = new Set(model.items);
          select('activeItems', model.activeItems.filter(item => current.has(item)));
          select('selectedItems', model.selectedItems.filter(item => current.has(item)));
        }
        if (key === 'value' || key === 'valueSelection') valueRevision++;
        if (key === 'value') changed.fire(model.value);
      }
      refresh();
      return true;
    },
  });
  return { api, accept };
}
