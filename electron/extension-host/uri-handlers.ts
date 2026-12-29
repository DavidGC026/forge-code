import { asExtension } from './owner';
import { Disposable, Uri } from './vscode-api/primitives';
import type { FeaturePorts } from './feature-ports';
import { parseExternalLink, type UriDelivery } from '../extensions/domain/extension-uri';

type Handler = { handleUri(uri: Uri): unknown };

export class HostUriHandlers {
  private handlers = new Map<string, { id: number; handler: Handler; subscription: Disposable }>();
  private next = 1;
  constructor(private ports: FeaturePorts) {}

  window(owner: string) {
    return {
      registerUriHandler: (handler: Handler) => {
        if (typeof handler?.handleUri !== 'function' || this.handlers.has(owner))
          throw new TypeError('Manejador de enlaces inválido o duplicado.');
        const id = this.next++;
        const send = (register: boolean) => {
          void this.ports.send(owner, 'uri', { id, register }).catch(() =>
            this.ports.warn(owner, 'No se pudo registrar el manejador de enlaces.'));
        };
        const subscription = new Disposable(() => {
          if (this.handlers.get(owner)?.id !== id) return;
          this.handlers.delete(owner);
          send(false);
        });
        this.handlers.set(owner, { id, handler, subscription });
        send(true);
        return subscription;
      },
    };
  }

  env(owner: string) {
    return {
      asExternalUri: async (uri: Uri) => {
        const link = uri instanceof Uri && parseExternalLink(uri.toString());
        if (!link || (link.kind === 'extension' && link.owner !== owner.toLowerCase()))
          throw new TypeError('Se requiere una URL HTTPS o un enlace de esta extensión.');
        return uri;
      },
      openExternal: async (uri: Uri) => {
        const link = uri instanceof Uri && parseExternalLink(uri.toString());
        if (!link) return false;
        return (await this.ports.send(owner, 'openExternal', { value: link.value })) === true;
      },
    };
  }

  async accept(owner: string, delivery: UriDelivery) {
    const entry = this.handlers.get(owner);
    const link = parseExternalLink(delivery?.value);
    if (!entry || delivery?.id !== entry.id || link?.kind !== 'extension' || link.owner !== owner.toLowerCase()) return false;
    // Handler exceptions may contain the callback query. Do not log or
    // propagate their messages to the caller.
    try {
      await asExtension(owner, () => entry.handler.handleUri(Uri.parse(link.value)));
      return true;
    } catch { return false; }
  }

  release(owner?: string) {
    for (const [key, item] of this.handlers) if (!owner || owner === key) item.subscription.dispose();
  }
}
