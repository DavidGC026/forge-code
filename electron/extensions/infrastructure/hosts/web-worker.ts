import { BrowserView, session } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import type { ExtensionHostDescriptor, RpcEnvelope } from '../../domain/rpc-protocol';
import type { HostProcessHandle } from './utility-process-host';
import { browserPackage, readBrowserEntry, workerScheme } from './browser-package';

const dist = path.join(__dirname, '..', '..', '..');
const unused: string[] = [];
const policy = "default-src 'none'; connect-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'; worker-src ";

/** Only three immutable resources exist for this random in-memory origin.
 * The blank page may start a worker. The worker cannot spawn another one. */
function partition(bundle: Buffer) {
  const origin = workerScheme + '://w' + randomUUID();
  const url = origin + '/index.html';
  const resources = new Map<string, Uint8Array | string>([
    [url, '<!doctype html><meta charset="utf-8"><title>Forge Extension</title>'],
    [origin + '/runtime.js', new Uint8Array(fs.readFileSync(path.join(dist, 'web-host', 'runtime.js')))],
    [origin + '/bundle.js', new Uint8Array(bundle)],
  ]);
  const name = unused.pop() ?? workerScheme + '-' + randomUUID();
  const isolated = session.fromPartition(name, { cache: false });
  const block = (event: Electron.Event) => event.preventDefault();
  isolated.on('will-download', block);
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_web, _permission, answer) => answer(false));
  isolated.setDevicePermissionHandler(() => false);
  isolated.webRequest.onBeforeRequest((detail, answer) => {
    answer({ cancel: !resources.has(detail.url) || detail.method !== 'GET' ||
      (detail.resourceType === 'mainFrame' && detail.url !== url) || detail.resourceType === 'subFrame' });
  });
  isolated.protocol.handle(workerScheme, request => {
    const source = resources.get(request.url);
    if (!source || request.method !== 'GET') return new Response(null, { status: 403 });
    const html = request.url === url;
    return new Response(typeof source === 'string' ? source : new Uint8Array(source), { headers: {
      'Content-Type': html ? 'text/html;charset=utf-8' : 'text/javascript;charset=utf-8',
      'Content-Security-Policy': policy + (html ? "'self'" : "'none'"),
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    } });
  });
  return {
    isolated, url,
    release() {
      resources.clear();
      isolated.protocol.unhandle(workerScheme);
      isolated.webRequest.onBeforeRequest(null);
      isolated.removeListener('will-download', block);
      void Promise.all([isolated.clearStorageData(), isolated.clearCache(), isolated.closeAllConnections()])
        .then(() => { unused.push(name); }).catch(() => {});
    },
  };
}

function spawn(descriptor: ExtensionHostDescriptor): HostProcessHandle {
  const { isolated, url, release } = partition(readBrowserEntry(descriptor));
  let view: BrowserView;
  try {
    view = new BrowserView({ webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true, webviewTag: false,
      allowRunningInsecureContent: false, plugins: false, devTools: false, spellcheck: false,
      navigateOnDragDrop: false, disableDialogs: true, backgroundThrottling: false,
      preload: path.join(dist, 'worker-preload.js'),
    } });
  } catch (error) { release(); throw error; }
  const wc = view.webContents;
  const messages = new Set<(message: unknown) => void>();
  const exits = new Set<(code: number | null) => void>();
  const queue: RpcEnvelope[] = [];
  let ready = false, closed = false;
  const valid = (event: Electron.IpcMainEvent) => !closed && !wc.isDestroyed() && event.sender === wc &&
    event.senderFrame === wc.mainFrame && event.senderFrame.url === url;
  function end(failed: boolean) {
    if (closed) return;
    closed = true;
    queue.length = 0;
    messages.clear();
    if (!wc.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
    if (failed) for (const listener of exits) listener(1);
    exits.clear();
  }
  const fail = () => end(true);
  const kill = () => end(false);
  const block = (event: Electron.Event) => event.preventDefault();
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', block);
  wc.on('will-frame-navigate', block);
  wc.on('will-redirect', block);
  wc.on('will-attach-webview', block);
  wc.once('preload-error', fail);
  wc.once('render-process-gone', fail);
  wc.once('destroyed', () => { release(); fail(); });
  wc.ipc.on('worker:ready', event => {
    if (!valid(event) || ready) return;
    ready = true;
    for (const envelope of queue.splice(0)) wc.send('worker:dispatch', envelope);
  });
  wc.ipc.on('worker:error', event => { if (valid(event)) fail(); });
  wc.ipc.on('worker:message', (event, message) => {
    if (valid(event) && ready) for (const listener of messages) listener(message);
  });
  void wc.loadURL(url).catch(fail);
  return {
    kill,
    onExit(listener) { exits.add(listener); return () => { exits.delete(listener); }; },
    transport: {
      send(envelope) {
        if (closed) throw new Error('El Worker está cerrado.');
        if (ready) wc.send('worker:dispatch', envelope);
        else queue.push(envelope);
      },
      onMessage(listener) { messages.add(listener); return () => { messages.delete(listener); }; },
      close: kill,
    },
  };
}

export function webWorkerHost(descriptor: ExtensionHostDescriptor) {
  return browserPackage(descriptor, { spawn: () => spawn(descriptor) });
}
