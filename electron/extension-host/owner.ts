import { AsyncLocalStorage } from 'async_hooks';

/** Documents and editors retain object identity across extensions. Attribute
 * operations on those shared objects to the caller across await and events. */
const active = new AsyncLocalStorage<string>();

export function asExtension<T>(owner: string, fn: () => T): T {
  return active.run(owner, fn);
}

export function currentExtension() {
  return active.getStore();
}

export function bindExtension<T>(callback: (value: T) => unknown) {
  const owner = currentExtension();
  if (!owner) return callback;
  return function (this: unknown, value: T) {
    return asExtension(owner, () => callback.call(this, value));
  };
}
