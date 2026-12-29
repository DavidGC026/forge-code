import {
  authScopes, authText, validProvider, type AuthChoice, type AuthProvider, type AuthRegistration,
  type AuthSnapshot, type HostManageAuth, type ManageAuth, type RegisteredAuth,
} from '../domain/authentication';

export type AuthOwner = { id: string; authentication?: readonly AuthProvider[]; activationEvents?: readonly string[] };
type Options = {
  trusted(): boolean;
  changed(): void;
  activate(owner: string, reason: string): Promise<void>;
  choose(title: string, detail: string, options: string[]): Promise<number>;
  manage(owner: string, action: HostManageAuth): Promise<unknown>;
};

/** Account labels and consent are handled here. Provider sessions, ids and
 * credentials remain inside the extension host, including during sign out. */
export class AuthenticationService {
  private revision = 0;
  private next = 1;
  private owners = new Set<string>();
  private declarations = new Map<string, string | null>();
  private registry = new Map<string, RegisteredAuth>();
  constructor(private options: Options) {}

  begin(records: AuthOwner[]) {
    this.owners = new Set(records.map(record => record.id));
    this.registry.clear();
    this.declarations.clear();
    for (const record of records) {
      const ids = new Set(record.authentication?.map(provider => provider.id));
      for (const event of record.activationEvents ?? []) {
        if (event.startsWith('onAuthenticationRequest:')) ids.add(event.slice('onAuthenticationRequest:'.length));
      }
      for (const id of ids) if (validProvider(id)) {
        this.declarations.set(id, this.declarations.has(id) ? null : record.id);
      }
    }
    this.changed();
  }

  release(owner: string) {
    this.owners.delete(owner);
    const size = this.registry.size;
    for (const [key, item] of this.registry) if (item.owner === owner) this.registry.delete(key);
    if (size !== this.registry.size) this.changed();
  }

  private changed() { this.revision++; this.options.changed(); }

  snapshot(): AuthSnapshot {
    const providers = this.options.trusted()
      ? Array.from(this.registry.values(), ({ owner, key, id, label }) => ({ owner, key, id, label })) : [];
    return { revision: this.revision, providers };
  }

  register(owner: string, change: AuthRegistration) {
    if (!this.owners.has(owner) || !validProvider(change?.id) ||
        !Number.isSafeInteger(change.registration) || change.registration < 1) return false;
    const { id, registration } = change;
    const current = this.registry.get(id);
    if (change.register === false) {
      if (current?.owner !== owner || current.registration !== registration) return false;
      this.registry.delete(id);
    } else {
      const label = authText(change.label);
      if (change.register !== true || !this.options.trusted() || current || !label || this.registry.size >= 128 ||
          (this.declarations.has(id) && this.declarations.get(id) !== owner)) return false;
      this.registry.set(id, { key: this.next++, id, label, owner, registration });
    }
    this.changed();
    return true;
  }

  async resolve(requester: string, id: string) {
    const owners = this.owners;
    if (!owners.has(requester) || !this.options.trusted() || !validProvider(id)) return null;
    const owner = this.declarations.get(id);
    if (!this.registry.has(id) && owner && requester !== owner) {
      try { await this.options.activate(owner, 'onAuthenticationRequest:' + id); }
      catch { return null; }
    }
    const provider = this.registry.get(id);
    return this.owners === owners && this.options.trusted() && provider
      ? { owner: provider.owner, registration: provider.registration } : null;
  }

  async choose(requester: string, ask: AuthChoice) {
    const provider = this.registry.get(ask?.id);
    const scopes = authScopes(ask?.scopes);
    if (!provider || !scopes || !this.owners.has(requester) || !this.options.trusted() ||
        provider.registration !== ask.registration || !Array.isArray(ask.labels) || ask.labels.length > 64)
      return -1;
    const labels = ask.labels.map(item => authText(item, 80));
    const info = provider.label + ' (' + provider.id + ') · ' + provider.owner;
    const access = requester + ' solicita acceso mediante ' + info + '.\nPermisos solicitados\n' +
      (scopes.length ? scopes.join('\n') : 'Predeterminados del proveedor');
    const live = () => this.owners.has(requester) && this.registry.get(ask.id) === provider && this.options.trusted();
    if (ask.intent === 'create') {
      const detail = authText(ask.detail, 256);
      const result = await this.options.choose('¿Iniciar sesión y compartirla con la extensión?',
        access + (detail ? '\n\nMensaje de la extensión\n' + detail : ''), ['Iniciar y compartir']);
      return live() && result === 0 ? 0 : -1;
    }
    const remove = ask.intent === 'remove';
    if ((!remove && ask.intent !== 'share') || (remove && requester !== provider.owner) ||
        !labels.length || labels.some(label => !label)) return -1;
    const title = remove ? '¿Qué sesión quieres cerrar?' : '¿Permitir que la extensión use una sesión?';
    const detail = remove ? 'Proveedor de la cuenta\n' + info : access;
    for (let offset = 0; offset < labels.length && live(); offset += 3) {
      const page = labels.slice(offset, offset + 3);
      const actions = page.map((_, index) => (remove ? 'Cerrar ' : 'Compartir ') + (index + offset + 1));
      const more = offset + page.length < labels.length;
      const listing = page.map((label, i) => (offset + i + 1) + '. ' + label).join('\n');
      const answer = await this.options.choose(title, detail + '\n\n' + listing, more ? [...actions, 'Más cuentas'] : actions);
      if (!live() || !Number.isInteger(answer) || answer < 0) return -1;
      if (answer < page.length) return offset + answer;
      if (!more || answer !== page.length) return -1;
    }
    return -1;
  }

  async manage(query: ManageAuth) {
    if (!this.options.trusted() || (query?.action !== 'signOut' && query?.action !== 'forget')) return false;
    const provider = [...this.registry.values()].find(p => p.key === query.key);
    if (!provider) return false;
    const { owner, id, registration } = provider;
    return await this.options.manage(owner, { action: query.action, id, registration }).catch(() => false) === true;
  }
}
