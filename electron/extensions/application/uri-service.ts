import { parseExternalLink, type UriDelivery, type UriRegistration } from '../domain/extension-uri';

type Options = {
  trusted(): boolean;
  approve(message: string, detail: string, choice: string): Promise<boolean>;
  activate(owner: string, reason: string): Promise<void>;
  open(https: string): Promise<void>;
  deliver(owner: string, event: UriDelivery): Promise<unknown>;
};
export type UriOwner = { id: string; activationEvents?: readonly string[] };

export class UriService {
  private handlers = new Map<string, number>();
  private owners = new Map<string, UriOwner>();
  private pending = new Set<string>();
  constructor(private options: Options) {}

  begin(records: UriOwner[]) {
    this.handlers.clear();
    this.owners = new Map(records.map(record => [record.id.toLowerCase(), record]));
    this.pending = new Set();
  }

  release(owner: string) {
    this.handlers.delete(owner);
    this.owners.delete(owner.toLowerCase());
  }

  register(owner: string, change: UriRegistration) {
    if (this.owners.get(owner.toLowerCase())?.id !== owner || !Number.isSafeInteger(change?.id) || change.id <= 0)
      return false;
    if (change.register === true && !this.handlers.has(owner)) this.handlers.set(owner, change.id);
    else if (change.register === false && this.handlers.get(owner) === change.id) this.handlers.delete(owner);
    else return false;
    return true;
  }

  async open(value: unknown, caller?: string) {
    const link = parseExternalLink(value);
    const owners = this.owners;
    const live = () => this.options.trusted() && this.owners === owners &&
      (caller === undefined || owners.get(caller.toLowerCase())?.id === caller);
    if (!link || !live()) return false;
    const key = link.kind === 'extension' ? link.owner : caller;
    const active = this.pending;
    if (!key || active.has(key) || active.size >= 8) return false;
    active.add(key);
    try {
      if (link.kind === 'https') {
        if (!caller || !await this.options.approve('¿Abrir el navegador?',
          caller + ' solicita abrir un enlace en ' + link.origin + '.', 'Abrir enlace') || !live()) return false;
        await this.options.open(link.value);
        return true;
      }
      const target = owners.get(link.owner);
      if (!target) return false;
      const id = this.handlers.get(target.id);
      const canActivate = target.activationEvents?.some(event => ['onUri', '*', 'onStartupFinished'].includes(event));
      if (!id && !canActivate) return false;
      const detail = (caller ? caller + ' solicita entregar el enlace a ' : 'El enlace se entregará a ') +
        target.id + '. Puede incluir datos de inicio de sesión. Continúa solo si esperabas esta solicitud.';
      if (!await this.options.approve('¿Permitir que la extensión reciba el enlace?', detail, 'Entregar enlace') || !live())
        return false;
      if (!owners.has(link.owner)) return false;
      if (!id) await this.options.activate(target.id, 'onUri');
      const current = this.handlers.get(target.id);
      if (!current || (id && id !== current) || !live()) return false;
      return await this.options.deliver(target.id, { id: current, value: link.value }) === true;
    } catch { return false; }
    finally { active.delete(key); }
  }
}
