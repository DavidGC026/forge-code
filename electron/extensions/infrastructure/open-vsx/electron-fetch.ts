import { net } from 'electron';
import type { CatalogFetch } from './http';

/** net.fetch in our Electron runtime aborts a manual redirect without
 * returning its destination. Surface the Location to the registry policy
 * before a fresh, credential-free request is sent. */
export const catalogFetch: CatalogFetch = (input, init) => new Promise<Response>((resolve, reject) => {
  const request = net.request({ url: input, method: 'GET', redirect: 'manual', credentials: 'omit' });
  const signal = init?.signal;
  const abort = () => { reject(new Error('Descarga cancelada.')); request.abort(); };
  request.once('close', () => signal?.removeEventListener('abort', abort));
  request.on('error', reject);
  request.once('redirect', (status, _method, location) => {
    resolve(new Response(null, { status, headers: { location } }));
    request.abort();
  });
  request.once('response', response => {
    try {
      const status = response.statusCode;
      const headers = new Headers();
      const size = response.headers['content-length'];
      if (typeof size === 'string') headers.set('content-length', size);
      if (status < 200 || status >= 300 || status === 204 || status === 205) {
        response.on('error', () => {});
        resolve(new Response(null, { status, headers }));
        request.abort();
        return;
      }
      let finished = false;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const fail = () => {
            if (!finished) controller.error(new Error('Descarga interrumpida.'));
            finished = true;
          };
          response.on('data', chunk => { if (!finished) controller.enqueue(chunk); });
          response.on('error', fail);
          response.on('aborted', fail);
          request.once('close', fail);
          request.on('error', fail);
          request.on('abort', fail);
          response.once('end', () => {
            if (!finished) controller.close();
            finished = true;
          });
        },
        cancel() { finished = true; request.abort(); },
      });
      resolve(new Response(body, { status, headers }));
    } catch (error) { reject(error); request.abort(); }
  });
  if (signal?.aborted) return abort();
  signal?.addEventListener('abort', abort, { once: true });
  request.end();
});
