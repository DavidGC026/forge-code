import { testLimits, testOutput, testText, type TestState, type TestNode, type TestTarget } from '../extensions/domain/testing';
import { resourcePath } from './vscode-api/resource-uri';
import type { Uri } from './vscode-api/primitives';
import type { TestItem, TestItems, TestMessage } from './vscode-api/test-types';

type Result = { state: TestState; duration?: number; messages?: readonly TestMessage[] };
type Entry = { key: number; group?: TestItems; result?: Result };

export function observed<T extends object>(value: T, changed: () => void) {
  return new Proxy(value, {
    set(target, property, next) {
      if (Reflect.get(target, property) === next) return true;
      if (!Reflect.set(target, property, next)) return false;
      changed();
      return true;
    },
  });
}
export const plain = (text?: string | { value: string }) => typeof text === 'string' ? text : text?.value;

function target(item: TestItem, result?: Result): TestTarget | undefined {
  const message = result?.messages?.find(msg => msg?.location);
  const uri = message?.location?.uri ?? item.uri;
  const range = message?.location?.range ?? item.range;
  if (!uri || uri.scheme !== 'file') return;
  return {
    path: resourcePath(uri), startLine: range?.start.line ?? 0, startCharacter: range?.start.character ?? 0,
    endLine: range?.end.line ?? 0, endCharacter: range?.end.character ?? 0,
  };
}

/** Membership is private to a controller. Display keys are stable for an
 * item's lifetime even when different folders use the same external id. */
export class TestTree {
  private entries = new WeakMap<TestItem, Entry>();
  private groups = new WeakMap<TestItems, TestItem>();
  private visible = new Map<number, TestItem>();
  private next = 1;
  readonly roots: TestItems;
  constructor(private changed: () => void) {
    this.roots = this.collection();
  }

  private entry(item: TestItem) {
    const meta = this.entries.get(item);
    if (!meta) throw new Error('La prueba no pertenece al controlador.');
    return meta;
  }
  private collection(parent?: TestItem): TestItems {
    const items = new Map<string, TestItem>();
    const check = (item: TestItem) => {
      const entry = this.entry(item);
      if (entry.group && entry.group !== group) throw new Error('La prueba ya pertenece a otra colección.');
      for (let p = parent; p; p = p.parent) if (p === item) throw new Error('La prueba no puede contenerse a sí misma.');
    };
    const group: TestItems = {
      get size() { return items.size; },
      [Symbol.iterator]: () => items.entries(),
      get: id => items.get(id),
      forEach: (fn, context) => items.forEach(item => fn.call(context, item, group)),
      add: item => {
        check(item);
        const previous = items.get(item.id);
        if (previous === item) return;
        if (previous) this.entry(previous).group = undefined;
        items.set(item.id, item);
        this.entry(item).group = group;
        this.changed();
      },
      delete: id => {
        const item = items.get(id);
        if (!item) return;
        this.entry(item).group = undefined;
        items.delete(id);
        this.changed();
      },
      replace: next => {
        const ids = new Set<string>();
        for (const item of next) {
          check(item);
          if (ids.has(item.id)) throw new Error('La colección contiene identificadores repetidos.');
          ids.add(item.id);
        }
        for (const item of items.values()) this.entry(item).group = undefined;
        items.clear();
        for (const item of next) group.add(item);
        this.changed();
      },
    };
    if (parent) this.groups.set(group, parent);
    return group;
  }

  create(id: string, label: string, uri?: Uri) {
    if (!testText(id) || !testText(label)) throw new TypeError('Identificador o nombre de prueba inválido.');
    const meta: Entry = { key: this.next++ };
    const groups = this.groups;
    let children: TestItems;
    const item = observed<TestItem>({
      id, label, uri, canResolveChildren: false, busy: false, tags: [],
      get children() { return children; },
      get parent() { return meta.group && groups.get(meta.group); },
    }, this.changed);
    children = this.collection(item);
    this.entries.set(item, meta);
    return item;
  }
  get(key: number) { return this.visible.get(key); }
  location(item: TestItem) { return target(item, this.entry(item).result); }
  set(item: TestItem, state: TestState, messages?: readonly TestMessage[], duration?: number) {
    this.entry(item).result = { state, messages: messages?.slice(0, testLimits.messages), duration };
    this.changed();
  }
  clear(input?: TestItem | readonly TestItem[]) {
    const pending = input ? (Array.isArray(input) ? [...input] : [input as TestItem]) : Array.from(this.roots, pair => pair[1]);
    while (pending.length) {
      const item = pending.pop()!;
      this.entry(item).result = undefined;
      for (const [, child] of item.children) pending.push(child);
    }
    this.changed();
  }
  snapshot() {
    const items: TestNode[] = [];
    let truncated = false;
    let size = 0;
    this.visible.clear();
    const visit = (collection: TestItems, depth: number, parent?: number) => {
      if (!collection.size) return;
      if (depth > testLimits.depth || items.length >= testLimits.items) { truncated = true; return; }
      const sorted: TestItem[] = [];
      for (const [, item] of collection) {
        if (sorted.length + items.length >= testLimits.items) { truncated = true; break; }
        sorted.push(item);
      }
      sorted.sort((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label));
      for (const row of sorted) {
        const { key, result } = this.entry(row);
        if (items.length >= testLimits.items) { truncated = true; return; }
        const node: TestNode = {
          key, parent, label: testText(row.label) || testText(row.id), detail: testText(row.description, 512),
          error: testText(plain(row.error), 1024), source: !!target(row, result),
          tags: row.tags?.slice(0, 16).map(tag => testText(tag.id, 128)).filter(Boolean) ?? [],
          expandable: !!row.canResolveChildren, busy: !!row.busy,
          state: result?.state ?? 'idle', duration: result?.duration,
          messages: result?.messages?.map(message => ({
            text: testOutput(plain(message?.message), 4096),
            expected: message?.expectedOutput !== undefined ? testOutput(message.expectedOutput, 4096) : undefined,
            actual: message?.actualOutput !== undefined ? testOutput(message.actualOutput, 4096) : undefined,
          })) ?? [],
        };
        size += JSON.stringify(node).length;
        if (size > testLimits.content) { truncated = true; return; }
        this.visible.set(key, row);
        items.push(node);
        visit(row.children, depth + 1, key);
      }
    };
    visit(this.roots, 0);
    return { items, truncated };
  }
}
