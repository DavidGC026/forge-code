import { DapConnection } from './connection';
import { Inspection } from './inspection';
import { SessionBreakpoints } from './breakpoints';
import { object } from './framing';
import type { Tracker, Descriptor, Message, Breakpoint } from '../vscode-api/debug-types';
import {
  debugNumber, debugText, type DebugControl, type DebugPhase, type DebugPoint, type DebugState,
} from '../../extensions/domain/debug-session';

type Options = {
  type: string; workspace: string; configuration: Message; descriptor: Descriptor; trackers: Tracker[];
  points(): DebugPoint[];
  breakpoints(): Breakpoint[];
  output(text: string): void;
  changed(): void;
  custom(name: string, body: Message): void;
  child?(configuration: Message): Promise<boolean>;
  ended(error?: Error): void;
};

/** DAP launches and configuration can overlap. Some adapters defer the
 * launch response until the client has sent configurationDone. */
export class DapSession {
  private wire: DapConnection;
  private inspector: Inspection;
  readonly breakpoints: SessionBreakpoints;
  private capabilities: Message = {};
  private phase: DebugPhase = 'starting';
  private reason?: string;
  private sequence = 0;
  private ended = false;
  private stopping?: Promise<void>;
  private didTerminate?: () => void;
  private initialized = false;
  private launching = false;
  private configuration?: Promise<void>;
  private syncing = Promise.resolve();
  private lastThread?: number;
  private transition = 0;

  constructor(private options: Options) {
    this.wire = new DapConnection({
      event: (name, body) => this.event(name, body),
      output: text => this.options.output(text),
      child: body => this.child(body),
      end: error => {
        this.ended = true;
        this.didTerminate?.();
        this.inspector.clear();
        this.options.ended(error);
      },
    }, options.trackers);
    this.inspector = new Inspection(this.wire, options.workspace, () => this.changed());
    this.breakpoints = new SessionBreakpoints(this.wire, () => this.changed());
  }

  snapshot(): DebugState {
    return { ...this.inspector.snapshot(), phase: this.phase, reason: this.reason, sequence: this.sequence,
      canStepBack: !!this.capabilities.supportsStepBack, canRestart: !!this.capabilities.supportsRestartRequest };
  }
  private changed() {
    if (this.ended) return;
    this.sequence++;
    this.options.changed();
  }
  async start() {
    try {
      const { descriptor, configuration, type, workspace } = this.options;
      if (configuration.request !== 'launch' && configuration.request !== 'attach') throw new Error('Petición DAP desconocida.');
      this.wire.connect(descriptor, workspace);
      this.capabilities = await this.wire.request('initialize', {
        clientID: 'forge-code', clientName: 'Forge Code', adapterID: type, locale: 'es',
        linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path',
        supportsVariableType: true, supportsVariablePaging: true,
        supportsRunInTerminalRequest: false, supportsStartDebuggingRequest: !!this.options.child,
      });
      this.launching = true;
      const launched = this.wire.request(configuration.request, configuration, 30000);
      if (this.initialized) this.configure();
      await launched;
      await this.configuration;
      if (this.ended || this.phase === 'stopping') return false;
      if (this.phase === 'starting') this.phase = 'running';
      this.changed();
      return true;
    } catch (error) {
      this.wire.dispose(error instanceof Error ? error : new Error('No se pudo iniciar la depuración.'));
      return false;
    }
  }

  private configure() {
    if (!this.launching || this.configuration) return;
    this.configuration = this.sendConfiguration().catch(error => this.wire.dispose(error));
  }
  private async sendConfiguration() {
    await this.sync();
    if (this.ended || this.phase === 'stopping') return;
    const filters = this.capabilities.exceptionBreakpointFilters;
    if (Array.isArray(filters) && filters.length) {
      const enabled = filters.map(object).filter(value => value.default === true).map(value => value.filter);
      await this.wire.request('setExceptionBreakpoints', { filters: enabled });
    }
    if (this.capabilities.supportsConfigurationDoneRequest && !this.ended && this.snapshot().phase !== 'stopping') await this.wire.request('configurationDone');
  }
  sync() {
    if (this.initialized && this.launching && !this.ended) {
      this.syncing = this.syncing.then(async () => {
        if (!this.ended && this.phase !== 'stopping') await this.breakpoints.sync(this.options.points(), this.options.breakpoints(), this.capabilities);
      });
    }
    return this.syncing;
  }

  private running() {
    this.transition++;
    this.inspector.clear();
    this.reason = undefined;
    this.phase = 'running';
    this.changed();
  }
  private event(name: string, body: Message) {
    switch (name) {
      case 'initialized': this.initialized = true; this.configure(); break;
      case 'capabilities': Object.assign(this.capabilities, object(body.capabilities)); this.changed(); break;
      case 'output':
        if (body.category !== 'telemetry' && typeof body.output === 'string') this.options.output(body.output);
        break;
      case 'stopped': {
        if (this.phase === 'stopping') return;
        this.transition++;
        this.phase = 'paused';
        this.reason = debugText(body.description) || debugText(body.reason);
        if (debugNumber(body.threadId)) this.lastThread = body.threadId;
        void this.inspector.load(this.lastThread).catch(() => this.options.output('No se pudo consultar la pila.\n'));
        this.changed();
        break;
      }
      case 'continued': if (this.phase !== 'stopping') this.running(); break;
      case 'thread':
        if (body.reason === 'started' && debugNumber(body.threadId)) this.lastThread ??= body.threadId;
        break;
      case 'exited':
        if (Number.isInteger(body.exitCode)) this.options.output('El programa terminó con código ' + body.exitCode + '.\n');
        break;
      case 'terminated': this.didTerminate?.(); void this.stop(false); break;
      case 'process': case 'loadedSource': case 'module': case 'breakpoint': break;
      default: this.options.custom(name, body);
    }
  }

  get closing() { return this.ended || this.phase === 'stopping'; }
  /** DAP children have the debugger type of their parent. The tasks belong
   * to the configuration chosen by the user and already ran for it. */
  private async child(body: Message) {
    const { type, configuration, child } = this.options;
    const input = object(body.configuration);
    if (this.closing || !child || (body.request !== 'launch' && body.request !== 'attach')) return false;
    return child({ ...input, type, request: body.request, name: debugText(input.name) || configuration.name,
      preLaunchTask: undefined, postDebugTask: undefined });
  }

  custom(command: string, args: unknown) { return this.wire.request(command, args); }
  async control(query: DebugControl) {
    if (this.ended || this.phase === 'stopping') return false;
    const { action } = query;
    if (action === 'stop') { await this.stop(true); return true; }
    if (action === 'pause') {
      if (this.phase !== 'running') return false;
      let threadId = this.lastThread;
      if (threadId === undefined) {
        const { threads } = await this.wire.request('threads');
        if (Array.isArray(threads)) threadId = threads[0]?.id;
      }
      if (!debugNumber(threadId)) return false;
      await this.wire.request('pause', { threadId });
      return true;
    }
    if (action === 'restart') {
      if (!this.capabilities.supportsRestartRequest) return false;
      const epoch = this.transition;
      await this.wire.request('restart');
      if (epoch === this.transition) this.running();
      return true;
    }
    if (this.phase !== 'paused') return false;
    if (action === 'thread') return this.inspector.thread(query.id);
    if (action === 'frame') return this.inspector.frame(query.id);
    if (action === 'location') return this.inspector.target(query.id);
    if (action === 'variables') return this.inspector.variables(query.id);
    const state = this.inspector.snapshot();
    if (action === 'evaluate') {
      if (!query.expression?.trim() || query.expression.length > 4096) return false;
      const result = await this.wire.request('evaluate', { expression: query.expression, frameId: state.frame, context: 'repl' });
      this.options.output('> ' + query.expression + '\n' + debugText(result.result, 16384) + '\n');
      return true;
    }
    if (!['continue', 'next', 'stepIn', 'stepOut', 'stepBack'].includes(action) || !debugNumber(state.thread) ||
        (action === 'stepBack' && !this.capabilities.supportsStepBack)) return false;
    const epoch = this.transition;
    this.lastThread = state.thread;
    await this.wire.request(action, { threadId: state.thread });
    if (this.transition === epoch && !this.ended && this.phase === 'paused') this.running();
    return true;
  }
  async stop(user = true) {
    if (this.ended || this.phase === 'stopping') return this.stopping;
    this.phase = 'stopping';
    this.transition++;
    this.inspector.clear();
    this.breakpoints.cancel();
    this.changed();
    this.stopping = Promise.resolve().then(() => this.disconnect(user));
    return this.stopping;
  }

  private async disconnect(user: boolean) {
    const terminate = user && this.options.configuration.request === 'launch';
    if (terminate && this.capabilities.supportsTerminateRequest) {
      // A terminate response can precede the final output and terminated
      // event by several reads. Give the adapter time to flush both.
      const event = new Promise<void>(resolve => { this.didTerminate = resolve; });
      const timer = setTimeout(() => this.didTerminate?.(), 1800);
      await Promise.all([this.wire.request('terminate', {}, 1800), event]).catch(() => undefined);
      clearTimeout(timer);
      this.didTerminate = undefined;
    }
    if (!this.ended) await this.wire.request('disconnect', { terminateDebuggee: terminate }, 1800).catch(() => undefined);
    this.wire.dispose();
  }
  dispose() { this.wire.dispose(); }
}
