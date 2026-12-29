import { viewToken } from '../../domain/webviews';

/** No file contents or paths are interpolated. The sandboxed preload
 * delivers exactly one output through the initial state. */
export function rendererPage(nonce: string) {
  if (!viewToken(nonce)) throw new Error('Nonce de salida no válido.');
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><style>
  html { color-scheme:dark; color:#D9DCE3; background:#191B20; font:13px system-ui,sans-serif }
  body { margin:0; padding:10px 12px; overflow-wrap:anywhere }
  * { box-sizing:border-box }
  img,canvas,svg { max-width:100% }
  pre { white-space:pre-wrap; margin:0 }
  .output { display:flow-root }
</style></head><body><div id="output" class="output"></div>
<script nonce="${nonce}" type="module">
  const api = acquireVsCodeApi();
  const source = api.getState();
  const listeners = new Set();
  const stop = new AbortController();
  const element = document.getElementById('output');
  let instance, state;
  const context = {
    workspace: { isTrusted: true },
    settings: { lineLimit: 1000, outputScrolling: true, outputWordWrap: true },
    getRenderer: async () => undefined,
    getState: () => state,
    setState: value => { state = structuredClone(value); },
  };
  if (source.messaging) {
    context.postMessage = message => api.postMessage({ kind: 'message', message });
    context.onDidReceiveMessage = (fn, self, disposables) => {
      const listener = value => fn.call(self, value);
      listeners.add(listener);
      const cleanup = { dispose: () => listeners.delete(listener) };
      disposables?.push(cleanup);
      return cleanup;
    };
    addEventListener('message', event => {
      if (event.origin !== location.origin || event.data?.kind !== 'message') return;
      for (const listener of listeners) listener(event.data.message);
    });
  }
  addEventListener('pagehide', () => {
    stop.abort();
    listeners.clear();
    instance?.disposeOutputItem?.(source.id);
  }, { once: true });
  try {
    const module = await import(source.module);
    instance = await module.activate(context);
    const bytes = Uint8Array.from(atob(source.data), char => char.charCodeAt(0));
    const text = () => new TextDecoder().decode(bytes);
    const item = {
      id: source.id, mime: source.mime, metadata: source.metadata,
      data: () => bytes, text, json: () => JSON.parse(text()),
      blob: () => new Blob([bytes], { type: source.mime })
    };
    await instance.renderOutputItem(item, element, stop.signal);
    const resize = () => api.postMessage({ kind: 'ready', height: Math.ceil(element.getBoundingClientRect().height) + 22 });
    new ResizeObserver(resize).observe(element);
    resize();
  } catch { api.postMessage({ kind: 'error' }); }
</script></body></html>`;
}
