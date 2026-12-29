import { ExtensionInstallError } from '../../domain/extension-install-error';

export type CatalogFetch = (input: string, init?: RequestInit) => Promise<Response>;
const failure = (message: string) => new ExtensionInstallError('download-failed', message);
const maxMetadata = 8 * 1024 * 1024;

export class RegistryHttp {
  readonly origin: string;
  constructor(private request: CatalogFetch, baseUrl = 'https://open-vsx.org') {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw failure('El catálogo debe usar HTTPS.');
    this.origin = url.origin;
  }

  url(value: unknown, redirect = false) {
    if (typeof value !== 'string' || value.length > 8192) throw failure('Dirección del catálogo inválida.');
    let url: URL;
    try { url = new URL(value); } catch { throw failure('Dirección del catálogo inválida.'); }
    const cdn = redirect && this.origin === 'https://open-vsx.org' && url.origin === 'https://openvsx.eclipsecontent.org';
    if (url.username || url.password || url.hash || (!cdn && (url.origin !== this.origin || !url.pathname.startsWith('/api/'))))
      throw failure('El recurso no pertenece al catálogo.');
    return url;
  }

  async bytes(source: string, limit: number, timeout = 15_000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      let address = this.url(source);
      for (let i = 0; i < 4; i++) {
        const response = await this.request(address.toString(), {
          signal: controller.signal, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        if (response.url) this.url(response.url, true);
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          const location = response.headers.get('location');
          if (!location) throw failure('Open VSX no indicó el destino del recurso.');
          address = this.url(new URL(location, address).href, true);
          continue;
        }
        if (response.status !== 200 || !response.body) {
          await response.body?.cancel();
          if (response.status === 404) throw new ExtensionInstallError('not-found', 'Open VSX no encontró esta versión.');
          throw failure('Open VSX respondió HTTP ' + response.status + '.');
        }
        const size = Number(response.headers.get('content-length'));
        const oversized = () => failure('La respuesta de Open VSX supera el tamaño permitido.');
        if (size > limit) { await response.body.cancel(); throw oversized(); }
        const reader = response.body.getReader();
        const chunks: Buffer[] = [];
        let total = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > limit) throw oversized();
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          }
          return Buffer.concat(chunks, total);
        } catch (error) {
          await reader.cancel().catch(() => {});
          throw error;
        } finally { reader.releaseLock(); }
      }
      throw failure('Open VSX devolvió demasiadas redirecciones.');
    } catch (error) {
      if (error instanceof ExtensionInstallError) throw error;
      throw failure(controller.signal.aborted ? 'Open VSX tardó demasiado en responder.' :
        'No se pudo conectar con Open VSX. Comprueba la conexión e inténtalo de nuevo.');
    } finally { clearTimeout(timer); }
  }

  async json(route: string): Promise<unknown> {
    const buffer = await this.bytes(this.origin + route, maxMetadata);
    try { return JSON.parse(buffer.toString('utf8')); }
    catch { throw failure('Open VSX devolvió datos ilegibles.'); }
  }
}
