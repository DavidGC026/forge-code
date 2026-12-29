import path from 'path';
import { Worker } from 'worker_threads';
import type { Found, ParseInput } from '../domain/problem-matchers';

function run(input: ParseInput, signal: AbortSignal, timeout: number) {
  return new Promise<Found[] | null>(resolve => {
    if (signal.aborted) return resolve(null);
    const worker = new Worker(path.join(__dirname, 'problem-worker.js'), {
      workerData: input, resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
    });
    let settled = false;
    const finish = (value: Found[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      void worker.terminate().catch(() => undefined);
      resolve(value);
    };
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, timeout);
    signal.addEventListener('abort', cancel, { once: true });
    worker.once('message', data => finish(Array.isArray(data) ? data : null));
    worker.once('error', cancel);
    worker.once('exit', cancel);
  });
}

/** Limit both concurrent workers and queued output. A slow contributed
 * expression never runs on the main thread. */
export class OutputParser {
  private lanes = [Promise.resolve(), Promise.resolve()];
  private next = 0;
  private pending = 0;
  constructor(private timeout = 1800) {}
  async parse(input: ParseInput, signal: AbortSignal) {
    if (this.pending >= 24 || signal.aborted) return null;
    this.pending++;
    const lane = this.next++ % this.lanes.length;
    const result = this.lanes[lane].then(() => run(input, signal, this.timeout)).catch(() => null);
    this.lanes[lane] = result.then(() => { this.pending--; });
    return result;
  }
}
