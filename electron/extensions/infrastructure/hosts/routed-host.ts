import { activityArea, type Outcome } from '../../domain/runtime-evidence';
import type {
  ExtensionHost, ExtensionHostDescriptor, ExtensionHostEvent, ExtensionHostInitializePayload,
  ExtensionHostRequestOptions, ExtensionHostState,
} from '../../application/ports/extension-host';
import { RPC_PROTOCOL_VERSION, RpcError, type RpcEnvelope } from '../../domain/rpc-protocol';
import { UtilityProcessExtensionHost, type HostProcessLauncher, type UtilityProcessHostOptions } from './utility-process-host';

export type Initial = Omit<ExtensionHostInitializePayload, 'protocol'>;
export type SeparateHost = {
  launcher: HostProcessLauncher;
  initialize(snapshot: Initial): Initial;
  request?(envelope: RpcEnvelope, delegate: (payload?: unknown) => Promise<unknown>): Promise<unknown>;
  forward?(method: string, payload: unknown, send: (data: unknown) => Promise<unknown>): Promise<unknown>;
};
type Options = UtilityProcessHostOptions & {
  observeRequest?(result: Outcome): void;
  initialize(): Initial;
  snapshot(): Omit<Initial, 'extensions'>;
  separate(descriptor: ExtensionHostDescriptor): SeparateHost;
};
type Delivery = { method: string; payload: unknown };
type Child = {
  host: ExtensionHost; generation: number; owner: string; commands: Set<string>;
  send: ExtensionHost['request']; started: Promise<ExtensionHostState>; pending: Delivery[]; detach(): void;
};
const shared = new Set(['configuration.update', 'documents.sync', 'editors.sync', 'window.theme', 'workspace.operation']);
const unavailable = () => new RpcError('HOST_UNAVAILABLE', 'La sesión de la extensión ya no está disponible.');

/** The local supervisor owns the generation. Separate hosts start only for
 * an activation, receive their own descriptor and never choose their owner. */
export class RoutedExtensionHost implements ExtensionHost {
  private local: UtilityProcessExtensionHost;
  private routes = new Map<string, ExtensionHostDescriptor>();
  private children = new Map<string, Child>();
  private subscribers = new Set<(event: ExtensionHostEvent) => void>();
  constructor(private options: Options) {
    this.local = new UtilityProcessExtensionHost({
      ...options, initialize: () => {
        const initial = options.initialize();
        this.routes.clear();
        const extensions = initial.extensions.filter(descriptor => {
          if (!descriptor.target || descriptor.target === 'node') return true;
          this.routes.set(descriptor.id, descriptor);
          return false;
        });
        return { ...initial, extensions };
      },
    });
    this.local.onEvent(event => {
      if (event.type === 'state' && event.state.status !== 'running') void this.stopChildren();
      this.emit(event);
    });
  }

  get processId() { return this.local.processId; }
  get state() { return this.local.state; }
  start() { return this.local.start(); }
  async restart(reason?: string) {
    await this.stopChildren(reason);
    return this.local.restart(reason);
  }
  async stop(reason?: string) {
    await Promise.all([this.stopChildren(reason), this.local.stop(reason)]);
  }
  onEvent(listener: (event: ExtensionHostEvent) => void) {
    this.subscribers.add(listener);
    return () => { this.subscribers.delete(listener); };
  }
  private emit(event: ExtensionHostEvent) {
    for (const listener of this.subscribers) {
      try { listener(event); } catch { this.options.warn?.('Falló un suscriptor del host.'); }
    }
  }

  private async stopChildren(reason?: string) {
    const children = [...this.children.values()];
    this.routes.clear();
    this.children.clear();
    await Promise.allSettled(children.map(child => {
      child.detach();
      return child.host.stop(reason);
    }));
  }

  private attached(child: Child) {
    return this.children.get(child.owner) === child && child.generation === this.state.generation &&
      this.state.status === 'running';
  }

  private live(child: Child) {
    const status = child.host.state.status;
    return this.attached(child) && (status === 'starting' || status === 'running');
  }

  private event(child: Child, event: ExtensionHostEvent) {
    if (!this.attached(child)) return;
    const { generation, owner } = child;
    if (event.type === 'state') {
      if (event.state.status !== 'disabled' && event.state.status !== 'stopped') return;
      child.pending.length = 0;
      child.detach();
      const message = event.state.lastError?.message ?? 'El proceso de la extensión se detuvo.';
      for (const command of child.commands) this.emit({ type: 'notification', generation,
        envelope: { v: RPC_PROTOCOL_VERSION, gen: generation, kind: 'event', id: 0, extensionId: owner,
          method: 'commands.unregister', payload: { extensionId: owner, command } } });
      child.commands.clear();
      this.emit({ type: 'separate-error', generation, extensionId: owner, message });
      return;
    }
    if (event.type === 'notification') {
      const { envelope } = event;
      if (envelope.extensionId !== owner) return;
      const data = envelope.payload as { command?: string; extensionId?: string };
      if (data?.extensionId !== owner) return;
      if (envelope.method === 'commands.register' || envelope.method === 'commands.unregister') {
        if (typeof data.command !== 'string' || !data.command || data.command.length > 512) return;
        if (envelope.method === 'commands.register') child.commands.add(data.command);
        else child.commands.delete(data.command);
      } else if (envelope.method !== 'diagnostics.unsupportedApi') return;
      this.emit({ ...event, generation, envelope: { ...envelope, gen: generation } });
    } else if (event.type === 'logs') {
      this.emit({ ...event, generation, entries: event.entries.map(entry => ({ ...entry, extensionId: owner })) });
    } else if (event.type === 'request-timeout') this.emit({ ...event, generation, extensionId: owner });
    else if (event.type === 'dropped') this.emit({ ...event, generation });
  }

  private spawn(descriptor: ExtensionHostDescriptor) {
    if (this.children.size >= 32) throw new RpcError('HOST_UNAVAILABLE', 'Demasiadas extensiones aisladas.');
    const owner = descriptor.id;
    const adapter = this.options.separate(descriptor);
    const host = new UtilityProcessExtensionHost({
      launcher: adapter.launcher, timers: this.options.timers, maxRestartsInWindow: 0, warn: this.options.warn,
      handshakeTimeoutMs: descriptor.target === 'ssh' ? 45_000 : 15_000,
      initialize: () => adapter.initialize({ ...this.options.snapshot(), extensions: [descriptor] }),
      onRequest: async envelope => {
        if (!this.live(child) || envelope.extensionId !== owner) throw unavailable();
        const delegate = async (payload: unknown = envelope.payload) => {
          if (!this.live(child) || !this.options.onRequest) throw unavailable();
          return this.options.onRequest({ ...envelope, payload, extensionId: owner, gen: child.generation });
        };
        return adapter.request ? adapter.request(envelope, delegate) : delegate();
      },
    });
    const child: Child = {
      send(method, payload, options) {
        const send = (value: unknown) => host.request(method, value, options);
        return adapter.forward ? adapter.forward(method, payload, send) : send(payload);
      },
      host, owner, generation: this.state.generation, pending: [], commands: new Set(),
      detach: host.onEvent(event => this.event(child, event)), started: Promise.resolve(host.state),
    };
    this.children.set(owner, child);
    child.started = host.start().then(state => {
      if (!this.live(child)) throw unavailable();
      for (const { method, payload } of child.pending) void child.send(method, payload).catch(() => {});
      child.pending.length = 0;
      return state;
    });
    return child;
  }

  async request(method: string, payload?: unknown, options?: ExtensionHostRequestOptions): Promise<unknown> {
    const id = options?.extensionId;
    const area = id && this.options.observeRequest && activityArea(method, payload);
    if (!area || !id) return this.route(method, payload, options);
    const generation = this.state.generation;
    let outcome: boolean | undefined;
    try {
      const result = await this.route(method, payload, options);
      outcome = true;
      return result;
    } catch (error) {
      if (!(error instanceof RpcError && ['CANCELLED', 'HOST_UNAVAILABLE'].includes(error.code))) outcome = false;
      throw error;
    } finally {
      if (outcome !== undefined && this.state.status === 'running' && generation === this.state.generation) {
        try { this.options.observeRequest?.({ id, area, generation, completed: outcome }); }
        catch { /* diagnostics must never mask an extension's response */ }
      }
    }
  }

  private async route(method: string, payload?: unknown, options?: ExtensionHostRequestOptions): Promise<unknown> {
    if (this.state.status !== 'running') throw unavailable();
    const owner = options?.extensionId;
    const target = owner && this.routes.get(owner);
    if (target) {
      const child = this.children.get(target.id) ?? (method === 'lifecycle.activate' ? this.spawn(target) : undefined);
      if (!child) throw unavailable();
      await child.started;
      if (!this.live(child)) throw unavailable();
      return child.send(method, payload, options);
    }
    if (!owner && method === 'documents.willSave') {
      const responses = [this.local.request(method, payload, options)];
      for (const child of this.children.values()) {
        if (!this.live(child) || child.host.state.status !== 'running') continue;
        responses.push(child.send(method, payload, options).then(result =>
          this.live(child) && Array.isArray(result) ? result.filter(group => group?.owner === child.owner) : []));
      }
      const results = await Promise.allSettled(responses);
      return results.flatMap(r => r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []);
    }
    if (!owner && shared.has(method)) {
      for (const child of this.children.values()) {
        if (child.host.state.status === 'starting') {
          if (child.pending.length < 256) child.pending.push({ method, payload });
          else void child.host.stop('Se excedió el límite de eventos pendientes.');
        } else if (child.host.state.status === 'running') {
          void child.send(method, payload).catch(() => {});
        }
      }
    }
    return this.local.request(method, payload, options);
  }
}
