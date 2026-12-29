import { ExtensionContextKeys } from '../domain/extension-context-keys';
import { RpcError } from '../domain/rpc-protocol';
import { quickEvent } from '../domain/quick-action';
import { decodeUiOperation } from '../domain/ui-validation';
import {
  UI_INPUT_LIMIT, UI_TEXT_LIMIT, UI_TIMEOUT,
  type UiAction, type UiChannel, type UiHostEvent, type UiProgress,
  type UiPrompt, type UiReply, type UiResource, type UiState, type UiStatus,
} from '../domain/workbench-ui';

interface Ports {
  changed: () => void;
  callback: (owner: string, event: UiHostEvent) => Promise<unknown>;
  clipboard: { readText(): string; writeText(text: string): void };
  trusted: () => boolean;
  canInteract: () => boolean;
  timeoutMs?: number;
}
type Pending = {
  resolve: (answer: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
  clipboardText?: string;
};
type RecordOf<T extends UiResource> = { id: number; view: T };
type Entry = RecordOf<UiChannel | UiPrompt | UiProgress | UiStatus> & { pending?: Pending };
const denied: UiReply = { ok: false };
const ok: UiReply = { ok: true };

export class WorkbenchUi {
  private readonly context = new ExtensionContextKeys();
  private readonly resources = new Map<number, Entry>();
  private readonly owners = new Set<string>();
  private next = 1;
  private revision = 0;
  private reveal: UiState['reveal'];

  constructor(private readonly ports: Ports) {}

  begin(owners: readonly string[]) {
    this.reset();
    owners.forEach(id => this.owners.add(id));
  }

  releaseOwner(owner: string) {
    this.owners.delete(owner);
    this.reset(owner);
  }

  reset(owner?: string) {
    if (this.context.release(owner)) this.update();
    for (const [key, entry] of this.resources) {
      if (!owner || entry.view.owner === owner) this.release(key);
    }
    if (!owner) this.owners.clear();
  }

  dismiss() {
    for (const [key, entry] of this.resources) if (entry.pending) this.release(key);
  }

  snapshot(): UiState {
    const state: UiState = { version: 1, revision: this.revision, channels: [], status: [], progress: [], prompts: [], reveal: this.reveal };
    for (const { view } of this.resources.values()) {
      if ('question' in view) state.prompts.push(view);
      else if ('name' in view) state.channels.push(view);
      else if ('itemId' in view) state.status.push(view);
      else state.progress.push(view);
    }
    const items = this.context.list();
    if (items.length) state.context = items;
    state.status.sort((a, b) => b.priority - a.priority || a.key - b.key);
    return state;
  }

  private update() {
    this.revision++;
    this.ports.changed();
  }

  private release(key: number, answer: unknown = null) {
    const item = this.resources.get(key);
    if (!item) return;
    this.resources.delete(key);
    if (this.reveal?.key === key) this.reveal = undefined;
    if (item.pending) {
      clearTimeout(item.pending.timer);
      item.pending.resolve(answer);
    }
    this.update();
  }

  async handle(owner: string, payload: unknown) {
    if (!this.owners.has(owner)) throw new RpcError('INVALID_PAYLOAD', 'Extensión fuera de la generación activa.');
    const body = decodeUiOperation(payload);
    if (body.op === 'reset') { this.reset(owner); return; }
    if (body.op === 'context') {
      if (this.context.set(owner, body.key, body.value)) this.update();
      return;
    }
    const { id } = body;
    const owned = [...this.resources.values()].filter(item => item.view.owner === owner);
    const entry = owned.find(e => e.id === id);
    const view = entry?.view;
    if (body.op === 'dispose') { if (view) this.release(view.key); return; }
    if (body.op === 'quick.update') {
      const previous = view && 'question' in view ? view.question : undefined;
      const next = body.question;
      if (!entry?.pending || !previous || previous.type === 'permission' || !previous.quick ||
          next.type !== previous.type || !next.quick || next.quick.revision <= previous.quick.revision ||
          next.quick.stamp < previous.quick.stamp) return false;
      entry.view = { key: entry.view.key, owner, question: next };
      this.update();
      return true;
    }
    if (body.op === 'output.write' || body.op === 'output.show') {
      if (!view || !('name' in view)) throw new RpcError('INVALID_PAYLOAD', 'Canal desconocido.');
      if (body.op === 'output.write') {
        const next = (body.replace ? '' : view.text) + body.text;
        view.clipped = (!body.replace && view.clipped) || body.clipped || next.length > UI_TEXT_LIMIT;
        view.text = next.slice(-UI_TEXT_LIMIT);
      } else {
        this.reveal = { key: view.key, show: body.show, preserveFocus: body.preserveFocus, revision: this.revision + 1 };
      }
      this.update();
      return;
    }
    if (body.op === 'status' && entry) {
      if (!view || !('itemId' in view) || view.itemId !== body.item.itemId || view.stamp >= body.item.stamp) {
        throw new RpcError('INVALID_PAYLOAD', 'Elemento de estado inválido.');
      }
      entry.view = { ...body.item, owner, key: view.key };
      this.update();
      return;
    }
    if (body.op === 'progress.report') {
      if (!view || !('cancellable' in view)) throw new RpcError('INVALID_PAYLOAD', 'Progreso desconocido.');
      if (body.message !== undefined) view.message = body.message;
      if (body.increment !== undefined) view.percent = Math.max(0, Math.min(100, (view.percent ?? 0) + body.increment));
      this.update();
      return;
    }
    if (entry || owned.length >= 32 || this.resources.size >= 96) {
      throw new RpcError('INVALID_PAYLOAD', 'Control duplicado o límite de recursos alcanzado.');
    }
    const key = this.next++;
    if (body.op === 'status') {
      this.resources.set(key, { id, view: { ...body.item, owner, key } });
    } else if (body.op === 'output.create') {
      this.resources.set(key, { id, view: { owner, key, name: body.name, text: '', clipped: false } });
    } else if (body.op === 'progress.start') {
      this.resources.set(key, { id, view: { owner, key, title: body.title, message: '', cancellable: body.cancellable, cancelling: false } });
    } else {
      if (!this.ports.canInteract() || owned.some(e => e.pending) ||
          [...this.resources.values()].filter(e => e.pending).length >= 8) return null;
      if (body.op === 'clipboard' && !this.ports.trusted()) return null;
      const question = body.op === 'clipboard' ? { type: 'permission' as const, operation: body.operation } : body.question;
      return new Promise(resolve => {
        const timer = setTimeout(() => this.release(key), this.ports.timeoutMs ?? UI_TIMEOUT);
        this.resources.set(key, { id, view: { key, owner, question },
          pending: { resolve, timer, clipboardText: body.op === 'clipboard' ? body.text : undefined } });
        this.update();
      });
    }
    this.update();
  }

  async act(action: UiAction): Promise<UiReply> {
    const entry = this.resources.get(action?.key);
    if (!entry) return denied;
    const { id, view } = entry;
    const { owner, key } = view;
    if (!this.owners.has(owner)) return denied;
    if ('itemId' in view) {
      if (action.action !== 'run' || !view.actionable || action.stamp !== view.stamp) return denied;
      try {
        return await this.ports.callback(owner, { event: 'run', id, stamp: view.stamp }) === true ? ok : denied;
      } catch { return denied; }
    }
    if ('name' in view) {
      if (action.action !== 'clear') return denied;
      view.text = '';
      view.clipped = false;
      this.update();
      return ok;
    }
    if ('cancellable' in view) {
      if (action.action !== 'cancel' || !view.cancellable || view.cancelling) return denied;
      view.cancelling = true;
      this.update();
      try { await this.ports.callback(owner, { event: 'cancel', id }); }
      catch { view.cancelling = false; this.update(); return denied; }
      return ok;
    }
    if (action.action === 'cancel') { this.release(key); return ok; }
    const q = view.question;
    if (q.type !== 'permission' && q.quick) {
      const event = quickEvent(id, q, action);
      if (!event) return denied;
      try { return await this.ports.callback(owner, event) === true ? ok : denied; }
      catch { return denied; }
    }
    if (q.type === 'permission' && action.action === 'allow' && this.ports.trusted()) {
      // The renderer never receives or provides the clipboard contents.
      try {
        if (q.operation === 'read') {
          const text = this.ports.clipboard.readText();
          this.release(key, text.length <= UI_TEXT_LIMIT ? text : null);
        } else {
          this.ports.clipboard.writeText(entry.pending?.clipboardText ?? '');
          this.release(key, true);
        }
      } catch { this.release(key); return denied; }
      return ok;
    }
    if (q.type === 'pick') {
      const valid = (index: number) => Number.isSafeInteger(index) && !!q.items[index] && !q.items[index].separator;
      if (action.action === 'focus' && valid(action.index) && q.trackFocus) {
        await this.ports.callback(owner, { event: 'focus', id, index: action.index }).catch(() => undefined);
        return ok;
      }
      if (action.action !== 'pick' || !Array.isArray(action.indices) || action.indices.length > q.items.length ||
        (!q.many && action.indices.length !== 1) || !action.indices.every(valid) ||
        new Set(action.indices).size !== action.indices.length) return denied;
      this.release(key, action.indices);
      return ok;
    }
    if (q.type !== 'input' || (action.action !== 'input' && action.action !== 'validate') ||
      typeof action.value !== 'string' || action.value.length > UI_INPUT_LIMIT) return denied;
    let reply = ok;
    if (q.validate) {
      try {
        const validation = await this.ports.callback(owner, { event: 'validate', id, value: action.value }) as
          { message?: string; severity?: number } | null;
        if (validation && typeof validation.message === 'string' && validation.message) {
          const severity = validation.severity === 1 || validation.severity === 2 ? validation.severity : 3;
          reply = { ok: severity !== 3, message: validation.message.slice(0, 2048), severity };
        }
      } catch { return { ok: false, message: 'No se pudo validar el valor.' }; }
    }
    if (this.resources.get(key) !== entry) return denied;
    if (action.action === 'input' && reply.ok) this.release(key, action.value);
    return reply;
  }
}
