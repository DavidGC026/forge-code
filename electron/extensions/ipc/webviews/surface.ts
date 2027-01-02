import { BrowserView, BrowserWindow, session, webContents } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { viewOrigin, viewScheme } from '../../domain/webviews';
import { webPath, webPolicy } from '../../application/webview-resources';
import type { SurfaceOptions, WebSurface } from '../../application/webview-service';

const unused: string[] = [];
const noCache = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

function partition(options: SurfaceOptions) {
  const name = unused.pop() ?? 'forge-view-' + randomUUID();
  const isolated = session.fromPartition(name, { cache: false });
  const block = (event: Electron.Event) => event.preventDefault();
  isolated.on('will-download', block);
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_web, _permission, answer) => answer(false));
  isolated.setDevicePermissionHandler(() => false);
  isolated.webRequest.onBeforeRequest((detail, answer) => {
    const pathname = webPath(options.token, detail.url);
    answer({ cancel: !options.live() || !pathname ||
      (detail.resourceType === 'mainFrame' && pathname !== '/index.html') || detail.resourceType === 'subFrame' });
  });
  isolated.protocol.handle(viewScheme, async request => {
    const pathname = webPath(options.token, request.url);
    const head = request.method === 'HEAD';
    if (!options.live() || !pathname || (!head && request.method !== 'GET')) return new Response(null, { status: 403 });
    if (pathname === '/index.html') return new Response(head ? null : options.html, {
      headers: { ...noCache, 'Content-Type': 'text/html;charset=utf-8',
        'Content-Security-Policy': webPolicy(options.scripts, options.nonce, options.html, options.token),
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), payment=(), fullscreen=()' },
    });
    const file = await options.resource(pathname);
    if (!options.live() || !file) return new Response(null, { status: 404 });
    return new Response(head ? null : new Uint8Array(file.data), { headers: {
      ...noCache, 'Content-Type': file.type, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    } });
  });
  return {
    isolated,
    release() {
      isolated.protocol.unhandle(viewScheme);
      isolated.webRequest.onBeforeRequest(null);
      isolated.removeListener('will-download', block);
      // Never recycle a browser session while the old page can still use
      // it, or after failing to remove state from the preceding origin.
      void Promise.all([isolated.clearStorageData(), isolated.clearCache(), isolated.closeAllConnections()])
        .then(() => { unused.push(name); }).catch(() => {});
    },
  };
}

export function mountWebview(options: SurfaceOptions): WebSurface {
  const client = webContents.fromId(options.client);
  const host = client && BrowserWindow.fromWebContents(client);
  if (!host || host.webContents !== client || host.isDestroyed()) throw new Error('Falta la ventana principal.');
  const { isolated, release } = partition(options);
  let view: BrowserView;
  try {
    view = new BrowserView({ webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true, webviewTag: false,
      allowRunningInsecureContent: false, plugins: false, devTools: false, spellcheck: false,
      navigateOnDragDrop: false, disableDialogs: true,
      preload: path.join(__dirname, '..', '..', '..', 'webview-preload.js'),
    } });
  } catch (error) { release(); throw error; }
  view.setBackgroundColor('#181015');
  const wc = view.webContents;
  const url = viewOrigin(options.token) + '/index.html';
  let attached = false, disposed = false;
  const valid = () => !disposed && !wc.isDestroyed() && options.live();
  const allowed = (event: Electron.IpcMainEvent) => valid() && event.sender === wc &&
    event.senderFrame === wc.mainFrame && webPath(options.token, event.senderFrame.url) === '/index.html';
  const stop = (event: Electron.Event) => event.preventDefault();
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', stop);
  wc.on('will-frame-navigate', stop);
  wc.on('will-redirect', stop);
  wc.on('will-attach-webview', stop);
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.alt && !input.shift &&
      ['w', 's'].includes(input.key.toLowerCase())) {
      event.preventDefault();
      if (attached && valid() && !input.isAutoRepeat) {
        if (options.sidebar) client.focus();
        else options.shortcut(input.key.toLowerCase() === 's' ? 'save' : 'close');
      }
    }
  });
  // A native view takes the click without the workbench noticing.
  wc.on('focus', () => { if (attached && valid() && !options.sidebar) options.shortcut('focus'); });
  wc.ipc.on('view:initial', event => {
    event.returnValue = allowed(event) ? { scripts: options.scripts, state: options.state() } : null;
  });
  wc.ipc.on('view:message', (event, text) => { if (allowed(event)) options.message(text); });
  wc.ipc.on('view:state', (event, text) => { if (allowed(event)) options.save(text); });
  wc.ipc.on('view:link', (event, value) => { if (attached && allowed(event)) options.link(value); });
  wc.once('render-process-gone', () => { if (valid()) options.fail(); });
  wc.once('preload-error', () => { if (valid()) options.fail(); });
  const timer = setTimeout(() => { if (valid()) options.fail(); }, 15000);
  wc.once('destroyed', () => {
    clearTimeout(timer);
    release();
    if (!disposed && options.live()) options.fail();
  });
  void wc.loadURL(url).then(() => {
    clearTimeout(timer);
    if (valid()) options.ready();
  }, () => { if (valid()) options.fail(); });

  function detach() {
    if (attached && !host!.isDestroyed() && !wc.isDestroyed()) host!.removeBrowserView(view);
    attached = false;
  }
  return {
    layout(bounds) {
      if (!valid() || host.isDestroyed() || !bounds) return detach();
      if (!attached) host.addBrowserView(view);
      attached = true;
      view.setBounds(bounds);
    },
    focus() { if (attached && valid()) wc.focus(); },
    post(message) { if (options.scripts && valid()) wc.send('view:post', message); },
    dispose() {
      if (disposed) return;
      disposed = true;
      detach();
      clearTimeout(timer);
      if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
    },
  };
}
