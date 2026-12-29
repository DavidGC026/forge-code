import { testLimits, testOutput, type TestState } from '../extensions/domain/testing';
import { CancellationTokenSource } from './vscode-api/primitives';
import type { Location } from './vscode-api/diagnostics';
import type { RunProfile, TestItem, TestMessage, TestRunRequest } from './vscode-api/test-types';
import type { TestTree } from './test-tree';

type Messages = TestMessage | readonly TestMessage[];

export class TestRuns {
  private handler?: CancellationTokenSource;
  private invocation?: TestRunRequest;
  private cancelled = new WeakSet<TestRunRequest>();
  private runs = new Set<() => void>();
  output = '';
  constructor(private tree: TestTree, private changed: () => void, private error: (text: string) => void) {}

  get watching() { return this.invocation?.continuous ? this.invocation.profile : undefined; }
  get active() { return !!this.handler || this.runs.size > 0; }
  start(profile: RunProfile, request: TestRunRequest) {
    if (this.active || (request.continuous && !profile.supportsContinuousRun)) return false;
    const source = new CancellationTokenSource();
    this.handler = source;
    this.invocation = request;
    this.output = '';
    this.tree.clear(request.include);
    void Promise.resolve().then(() => {
      if (!source.token.isCancellationRequested) return profile.runHandler(request, source.token);
    }).catch(() => {
      if (this.handler !== source) return;
      this.error('El perfil no pudo completar las pruebas.');
      this.cancel();
    }).finally(() => {
      // A continuous handler can return as soon as it installs listeners.
      // Its token and original request outlive each individual TestRun.
      if (this.handler === source && request.continuous) return;
      if (this.handler === source) { this.handler = undefined; this.invocation = undefined; }
      source.dispose();
      this.changed();
    });
    this.changed();
    return true;
  }
  create(request: TestRunRequest, name?: string, persist = true) {
    if (this.cancelled.has(request)) throw new Error('La ejecución se ha cancelado.');
    if (this.runs.size >= 16) throw new Error('Demasiadas ejecuciones de pruebas.');
    const source = new CancellationTokenSource();
    const pending = new Set<TestItem>();
    let done = false;
    const update = (item: TestItem, state: TestState, message?: Messages, duration?: number) => {
      if (done) return;
      const list = message === undefined ? undefined : Array.isArray(message) ? message : [message];
      this.tree.set(item, state, list, duration);
      if (state === 'queued' || state === 'running') pending.add(item);
      else pending.delete(item);
    };
    const end = () => {
      if (done) return;
      done = true;
      for (const item of pending) this.tree.set(item, source.token.isCancellationRequested ? 'cancelled' : 'skipped');
      pending.clear();
      this.runs.delete(cancel);
      source.dispose();
      this.changed();
    };
    const cancel = () => { source.cancel(); end(); };
    this.runs.add(cancel);
    this.changed();
    return {
      name, isPersisted: persist, token: source.token,
      enqueued: (item: TestItem) => update(item, 'queued'),
      started: (item: TestItem) => update(item, 'running'),
      skipped: (item: TestItem) => update(item, 'skipped'),
      passed: (item: TestItem, duration?: number) => update(item, 'passed', undefined, duration),
      failed: (item: TestItem, messages: Messages, duration?: number) => update(item, 'failed', messages, duration),
      errored: (item: TestItem, messages: Messages, duration?: number) => update(item, 'errored', messages, duration),
      appendOutput: (output: string, _location?: Location, _item?: TestItem) => {
        if (done || typeof output !== 'string') return;
        this.output = (this.output + testOutput(output)).slice(-testLimits.output);
        this.changed();
      },
      end,
    };
  }
  cancel() {
    const handler = this.handler;
    if (this.invocation) this.cancelled.add(this.invocation);
    this.invocation = undefined;
    this.handler = undefined;
    for (const stop of [...this.runs]) stop();
    handler?.cancel();
    handler?.dispose();
    this.changed();
  }
}
