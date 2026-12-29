import type { InputRequest, PickRequest, QuickChange, UiAction, UiHostEvent } from './workbench-ui';
import { UI_INPUT_LIMIT } from './workbench-ui';

/** The extension can replace a list in response to typing. Text belongs
 * to the open control, indices must also match the latest set of objects. */
export function quickEvent(id: number, q: InputRequest | PickRequest, action: UiAction): UiHostEvent | undefined {
  const state = q.quick;
  if (!state?.enabled || action?.action !== 'quick' || !action.change) return;
  const { change } = action;
  const event = (value: QuickChange): UiHostEvent => ({ id, event: 'quick', change: value, stamp: state.stamp });
  if (change.kind === 'value') {
    if (typeof change.value !== 'string' || change.value.length > UI_INPUT_LIMIT) return;
    return event({ kind: 'value', value: change.value });
  }
  if (state.stamp !== action.stamp) return;
  const valid = (i: number) => Number.isSafeInteger(i) && q.type === 'pick' && !!q.items[i] && !q.items[i].separator;
  if (change.kind === 'button') {
    const { button, item } = change;
    const buttons = item === undefined ? state.buttons : valid(item) && q.type === 'pick' ? q.items[item].buttons : undefined;
    if (!buttons || !Number.isSafeInteger(button) || !buttons[button]) return;
    return event({ kind: 'button', item, button });
  }
  if (q.type === 'input') {
    if (change.kind !== 'accept' || (state.validation?.message && state.validation.severity === 3)) return;
    return event({ kind: 'accept', indices: [] });
  }
  if (change.kind === 'active') {
    if (change.index !== undefined && !valid(change.index)) return;
    return event({ kind: 'active', index: change.index });
  }
  if (change.kind !== 'selection' && change.kind !== 'accept') return;
  const { indices, kind } = change;
  if (!Array.isArray(indices) || indices.length > q.items.length || (!q.many && indices.length !== 1) ||
      !Array.from(indices).every(valid) || new Set(indices).size !== indices.length) return;
  return event({ kind, indices: [...indices] });
}
