import { contextPair } from './extension-context-keys';
import { RpcError } from './rpc-protocol';
import {
  UI_INPUT_LIMIT, UI_PICK_LIMIT, UI_TEXT_LIMIT,
  type QuickState, type QuickButton, type UiOperation, type Choice, type PickRequest, type InputRequest,
} from './workbench-ui';

function fail(): never {
  throw new RpcError('INVALID_PAYLOAD', 'Control de extensión inválido o demasiado grande.');
}
function text(value: unknown, max = 2048) {
  return typeof value === 'string' && value.length <= max ? value : fail();
}
const optional = (value: unknown) => value === undefined ? undefined : text(value);
const yes = (value: unknown) => value === true;
function buttons(list: QuickButton[]) {
  if (!Array.isArray(list) || list.length > 12) fail();
  return Array.from(list, b => {
    if (!b || typeof b.icon !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(b.icon)) fail();
    return { icon: b.icon, title: text(b.title, 256) };
  });
}
function positive(value: number) {
  return Number.isSafeInteger(value) && value > 0 ? value : fail();
}
function quick(data: QuickState, items?: Choice[], many = false): QuickState {
  if (!data) fail();
  const hint = data.validation;
  const state: QuickState = {
    stamp: positive(data.stamp), revision: positive(data.revision), valueRevision: positive(data.valueRevision),
    value: text(data.value, UI_INPUT_LIMIT), enabled: yes(data.enabled), busy: yes(data.busy),
    ignoreFocusOut: yes(data.ignoreFocusOut), buttons: buttons(data.buttons),
    step: data.step === undefined ? undefined : positive(data.step),
    totalSteps: data.totalSteps === undefined ? undefined : positive(data.totalSteps),
    keepScrollPosition: yes(data.keepScrollPosition),
  };
  if (hint) state.validation = { message: text(hint.message), severity: [1, 2].includes(hint.severity) ? hint.severity : 3 };
  if (items) {
    const index = (n: number) => Number.isSafeInteger(n) && items[n] && !items[n].separator ? n : fail();
    if (data.active !== undefined) state.active = index(data.active);
    const selected = data.selected ?? [];
    if (!Array.isArray(selected) || selected.length > (many ? items.length : 1)) fail();
    state.selected = [...new Set(Array.from(selected, index))];
  }
  return state;
}
function choice(item: Choice): Choice {
  if (!item) fail();
  return {
    ...(item.buttons?.length && { buttons: buttons(item.buttons) }),
    label: text(item.label), description: optional(item.description), detail: optional(item.detail),
    separator: yes(item.separator), picked: yes(item.picked), alwaysShow: yes(item.alwaysShow),
  };
}
function question(q: PickRequest | InputRequest): PickRequest | InputRequest {
  if (!q) fail();
  const shared = { title: optional(q.title), placeholder: optional(q.placeholder) };
  if (q.type === 'pick') {
    if (!Array.isArray(q.items) || q.items.length > UI_PICK_LIMIT) fail();
    const items = Array.from(q.items, choice);
    if (items.reduce((n, item) => n + (item.buttons?.length ?? 0), 0) > UI_PICK_LIMIT) fail();
    if (items.reduce((n,i) => n + i.label.length + (i.detail?.length ?? 0) +
      (i.description?.length ?? 0), 0) > 256 * 1024) fail();
    return {
      ...(q.quick !== undefined && { quick: quick(q.quick, items, yes(q.many)) }),
      ...shared, type: 'pick', items, many: yes(q.many), trackFocus: yes(q.trackFocus),
      description: yes(q.description), detail: yes(q.detail),
    };
  }
  if (q.type !== 'input') fail();
  if (q.selection !== undefined && (!Array.isArray(q.selection) || q.selection.length !== 2 ||
    !q.selection.every(n => Number.isSafeInteger(n) && n >= 0))) fail();
  return {
    ...(q.quick !== undefined && { quick: quick(q.quick) }),
    ...shared, type: 'input', prompt: optional(q.prompt), value: text(q.value, UI_INPUT_LIMIT),
    password: yes(q.password), selection: q.selection, validate: yes(q.validate),
  };
}

export function decodeUiOperation(value: unknown): UiOperation {
  const v = value as UiOperation;
  if (!v) fail();
  if (v.op === 'reset') return { op: 'reset' };
  if (v.op === 'context') {
    const [key, value] = contextPair(v.key, v.value);
    return { op: 'context', key, value };
  }
  const { id, op } = v;
  if (!Number.isSafeInteger(id) || id < 1) fail();
  switch (op) {
    case 'status': {
      const s = v.item;
      if (!s || !Number.isFinite(s.priority) || !Number.isSafeInteger(s.stamp) || s.stamp < 1) fail();
      return { op, id, item: {
        itemId: text(s.itemId, 256), label: text(s.label, 512), title: optional(s.title),
        tooltip: optional(s.tooltip), accessibility: optional(s.accessibility), right: yes(s.right),
        color: optional(s.color), background: optional(s.background), actionable: yes(s.actionable),
        priority: s.priority, stamp: s.stamp,
        ...(s.language && { language: {
          severity: s.language.severity === 1 || s.language.severity === 2 ? s.language.severity : 0,
          busy: yes(s.language.busy),
        } }),
      } };
    }
    case 'output.create': return { op, id, name: text(v.name, 200).trim() || fail() };
    case 'output.write': return { op, id, text: text(v.text, UI_TEXT_LIMIT), replace: yes(v.replace), clipped: yes(v.clipped) };
    case 'output.show': return { op, id, show: yes(v.show), preserveFocus: yes(v.preserveFocus) };
    case 'progress.start': return { op, id, title: text(v.title), cancellable: yes(v.cancellable) };
    case 'progress.report': {
      if (v.increment !== undefined && !Number.isFinite(v.increment)) fail();
      return { op, id, message: optional(v.message), increment: v.increment };
    }
    case 'quick.update':
    case 'question': return { op, id, question: question(v.question) };
    case 'clipboard': {
      if (v.operation !== 'read' && v.operation !== 'write') fail();
      return { op, id, operation: v.operation, text: v.operation === 'write' ? text(v.text, UI_TEXT_LIMIT) : undefined };
    }
    case 'dispose': return { op, id };
    default: return fail();
  }
}
