import { asExtension } from '../owner';
import { Disposable, type Event } from './primitives';

/** Release a shared event's subscriptions even when the extension forgot
 * to put the returned disposable in context.subscriptions. */
export class OwnedEvents {
  private readonly owners = new Map<string, Set<Disposable>>();

  wrap<T>(owner: string, source: Event<T>): Event<T> {
    return (fn, thisArg, disposables) => {
      const local = this.owners.get(owner) ?? new Set<Disposable>();
      this.owners.set(owner, local);
      const inner = asExtension(owner, () => source(fn, thisArg));
      const subscription = new Disposable(() => {
        local.delete(subscription);
        inner.dispose();
      });
      local.add(subscription);
      disposables?.push(subscription);
      return subscription;
    };
  }

  release(owner?: string) {
    for (const [id, local] of this.owners) {
      if (owner && owner !== id) continue;
      for (const sub of local) sub.dispose();
      this.owners.delete(id);
    }
  }
}
