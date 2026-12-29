/** One extension per worker. The string owner remains constant across
 * callbacks, including timers and async operations. For a UI timeout only
 * attribute a parent while it is unambiguous. */
export class AsyncLocalStorage<T> {
  private owner?: T;
  private pending = new Set<T>();
  private current?: T;
  getStore() {
    if (this.owner !== undefined) return this.owner;
    if (this.current !== undefined) return this.current;
    if (this.pending.size === 1) return [...this.pending][0];
    return undefined;
  }

  run<R>(value: T, callback: () => R): R {
    if (typeof value === 'string') {
      if (this.owner !== undefined && this.owner !== value) throw new Error('Se esperaba una sola extensión por Worker.');
      this.owner = value;
      return callback();
    }
    const previous = this.current;
    this.current = value;
    try {
      const result = callback();
      if (result instanceof Promise) {
        this.pending.add(value);
        const clear = () => { this.pending.delete(value); };
        void result.then(clear, clear);
      }
      return result;
    } finally {
      this.current = previous;
    }
  }
}
