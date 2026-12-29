import {
  authScopes, authText, validProvider, type AuthChoice, type AuthProvider, type HostManageAuth,
} from '../extensions/domain/authentication';
import { asExtension } from './owner';
import type { FeaturePorts } from './feature-ports';
import { Disposable, EventEmitter, type Event } from './vscode-api/primitives';
import { OwnedEvents } from './vscode-api/owned-events';

type Session = {
  id: string; accessToken: string; scopes: readonly string[]; account: { id: string; label: string };
};
type Changes = { added?: Session[]; removed?: Session[]; changed?: Session[] };
type Provider = {
  getSessions(scopes?: readonly string[]): PromiseLike<readonly Session[]>;
  createSession(scopes: readonly string[]): PromiseLike<Session>;
  removeSession(id: string): PromiseLike<void>;
  onDidChangeSessions: Event<Changes>;
};
type GetOptions = {
  createIfNone?: boolean; silent?: boolean; forceNewSession?: boolean | { detail?: string };
  clearSessionPreference?: boolean;
};
type Entry = AuthProvider & {
  owner: string; registration: number; provider: Provider; multiple: boolean;
  subscription: Disposable; epoch: number;
};
type Grant = { requester: string; provider: Entry; id: string; account: string };

function checkedSession(session: Session, requested?: string[]): Session | undefined {
  const { id, accessToken, account } = session ?? {};
  const scopes = authScopes(session?.scopes);
  if (typeof id !== 'string' || !id || typeof account?.id !== 'string' || !account.id ||
      typeof accessToken !== 'string' || !accessToken || !authText(account.label) || !scopes ||
      (requested && JSON.stringify(scopes) !== JSON.stringify(requested))) return;
  return { id, accessToken, scopes, account: { id: account.id, label: account.label } };
}

export class HostAuthentication {
  private next = 1;
  private entries = new Map<string, Entry>();
  private granted = new Map<string, Grant>();
  private listeners = new OwnedEvents();
  private changed = new EventEmitter<{ provider: AuthProvider }>();
  private callers = new Map<string, object>();
  constructor(private ports: FeaturePorts) {}

  api(owner: string) {
    const caller = this.callers.get(owner) ?? {};
    this.callers.set(owner, caller);
    return {
      onDidChangeSessions: this.listeners.wrap(owner, this.changed.event),
      registerAuthenticationProvider: (id: string, label: string, provider: Provider,
        options?: { supportsMultipleAccounts?: boolean }) => {
        if (this.callers.get(owner) !== caller) throw new Error('La extensión ya no está activa.');
        return this.register(owner, id, label, provider, !!options?.supportsMultipleAccounts);
      },
      getSession: (id: string, scopes: readonly string[], options?: GetOptions) =>
        this.session(owner, caller, id, scopes, options ?? {}),
    };
  }

  private notify(entry: Entry) {
    this.changed.fire({ provider: { id: entry.id, label: entry.label } });
  }

  private revoke(entry: Entry, changes?: Changes) {
    entry.epoch++;
    const revoked = changes
      ? new Set([...(changes.removed ?? []), ...(changes.changed ?? [])].map(item => item.id)) : null;
    for (const [key, grant] of this.granted) {
      if (grant.provider === entry && (!revoked || revoked.has(grant.id))) this.granted.delete(key);
    }
    this.notify(entry);
  }

  private register(owner: string, id: string, label: string, provider: Provider, multiple: boolean) {
    if (!validProvider(id) || !authText(label) || this.entries.has(id) ||
        typeof provider?.getSessions !== 'function' || typeof provider.createSession !== 'function' ||
        typeof provider.removeSession !== 'function' || typeof provider.onDidChangeSessions !== 'function')
      throw new TypeError('Proveedor de autenticación inválido o duplicado.');
    const registration = this.next++;
    const send = (register: boolean) => this.ports.send(owner, 'auth.register', { id, label: authText(label), registration, register });
    let listener: Disposable;
    const subscription = new Disposable(() => {
      if (this.entries.get(id) !== entry) return;
      this.entries.delete(id);
      this.revoke(entry);
      void send(false).catch(() => undefined);
      try { listener?.dispose(); } catch { this.ports.warn(owner, 'No se pudo cerrar el evento de cuentas.'); }
    });
    const entry = { id, label: authText(label), owner, provider, registration, multiple, subscription, epoch: 0 };
    listener = asExtension(owner, () => provider.onDidChangeSessions(changes => {
      if (this.entries.get(id) === entry) this.revoke(entry, changes);
    }));
    this.entries.set(id, entry);
    void send(true).then(ok => {
      if (ok !== true) subscription.dispose();
    }, () => subscription.dispose());
    return subscription;
  }

  private async read(entry: Entry, scopes?: string[]) {
    try {
      const list = await asExtension(entry.owner, () => entry.provider.getSessions(scopes?.slice()));
      if (!Array.isArray(list)) return [];
      const seen = new Set<string>();
      const sessions: Session[] = [];
      for (const raw of list) {
        const session = checkedSession(raw, scopes);
        if (!session || seen.has(session.id)) continue;
        seen.add(session.id);
        sessions.push(session);
        if (sessions.length >= 64) break;
      }
      return sessions;
    } catch { throw new Error('No se pudieron consultar las sesiones del proveedor.'); }
  }

  private async choose(owner: string, entry: Entry, data: Omit<AuthChoice, 'id' | 'registration'>) {
    return this.ports.send(owner, 'auth.choose', {
      ...data, id: entry.id, registration: entry.registration,
    }) as Promise<number>;
  }

  private async session(requester: string, caller: object, id: string, requested: readonly string[], options: GetOptions) {
    const scopes = authScopes(requested);
    const create = !!options.createIfNone;
    const force = !!options.forceNewSession;
    if (!validProvider(id) || !scopes || (force && create) || ((force || create) && options.silent))
      throw new TypeError('Opciones de autenticación incompatibles.');
    if (this.callers.get(requester) !== caller) throw new Error('La extensión ya no está activa.');
    const match = await this.ports.send(requester, 'auth.resolve', { id }) as
      { owner: string; registration: number } | null;
    const entry = this.entries.get(id);
    if (!entry || !match || entry.registration !== match.registration || entry.owner !== match.owner)
      throw new Error('El proveedor solicitado no está disponible en esta carpeta.');
    const live = () => this.entries.get(id) === entry && this.callers.get(requester) === caller;
    const key = JSON.stringify([requester, id, scopes]);
    if (options.clearSessionPreference || force) this.granted.delete(key);
    const epoch = entry.epoch;
    const sessions = force ? [] : await this.read(entry, scopes);
    if (!live() || entry.epoch !== epoch) throw new Error('Cambió la lista de cuentas.');
    const grant = this.granted.get(key);
    const current = grant?.provider === entry && sessions.find(s => s.id === grant.id && s.account.id === grant.account);
    if (current) return current;
    this.granted.delete(key);
    if (options.silent || (!sessions.length && !force && !create)) return undefined;
    let selected: Session | undefined;
    if (sessions.length) {
      const choices = entry.multiple ? sessions : sessions.slice(0, 1);
      const answer = await this.choose(requester, entry, {
        intent: 'share', scopes, labels: choices.map(item => authText(item.account.label)),
      });
      if (Number.isInteger(answer) && entry.epoch === epoch) selected = choices[answer];
    } else {
      const detail = typeof options.forceNewSession === 'object' ? options.forceNewSession?.detail : undefined;
      const result = await this.choose(requester, entry, { intent: 'create', scopes, labels: [], detail: authText(detail) });
      if (result === 0 && live() && entry.epoch === epoch) {
        try {
          const session = await asExtension(entry.owner, () => entry.provider.createSession(scopes.slice()));
          selected = checkedSession(session, scopes);
        } catch { throw new Error('El proveedor no pudo iniciar sesión.'); }
      }
    }
    if (!selected || !live()) throw new Error('No se autorizó el acceso a la sesión.');
    this.granted.set(key, { requester, provider: entry, id: selected.id, account: selected.account.id });
    return selected;
  }

  async manage(owner: string, request: HostManageAuth) {
    const entry = this.entries.get(request?.id);
    if (!entry || entry.owner !== owner || entry.registration !== request.registration) return false;
    if (request.action === 'forget') { this.revoke(entry); return true; }
    if (request.action !== 'signOut') return false;
    const epoch = entry.epoch;
    const live = () => this.entries.get(request.id) === entry && entry.epoch === epoch;
    try {
      const sessions = await this.read(entry);
      if (!sessions.length || !live()) return false;
      const answer = await this.choose(owner, entry, {
        intent: 'remove', scopes: [], labels: sessions.map(item => authText(item.account.label)),
      });
      if (!Number.isInteger(answer) || !sessions[answer] || !live()) return false;
      const selected = sessions[answer];
      await asExtension(owner, () => entry.provider.removeSession(selected.id));
      if (live()) this.revoke(entry, { removed: [selected] });
      return true;
    } catch { return false; }
  }

  release(owner?: string) {
    this.listeners.release(owner);
    if (owner) this.callers.delete(owner);
    else this.callers.clear();
    for (const entry of this.entries.values()) if (!owner || entry.owner === owner) entry.subscription.dispose();
    for (const [key, grant] of this.granted) if (!owner || grant.requester === owner) this.granted.delete(key);
  }
}
