/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron';

// This preload runs sandboxed. Keep it self-contained, expose no Electron
// objects, and never let page code choose the channel or a target panel.
if (process.isMainFrame && location.protocol === 'forge-view:') {
  const initial = ipcRenderer.sendSync('view:initial') as { scripts: boolean; state?: string } | undefined;
  if (initial?.scripts) {
    let acquired = false;
    let state = initial.state;
    contextBridge.exposeInMainWorld('acquireVsCodeApi', () => {
      if (acquired) throw new Error('La vista ya obtuvo su API.');
      acquired = true;
      return Object.freeze({
        postMessage(value: unknown) {
          const text = JSON.stringify(value);
          if (!text || text.length > 512 * 1024) throw new RangeError('Mensaje de vista no válido.');
          ipcRenderer.send('view:message', text);
        },
        getState() { return state ? JSON.parse(state) : undefined; },
        setState(value: unknown) {
          const text = JSON.stringify(value);
          if (text && text.length > 128 * 1024) throw new RangeError('Estado de vista demasiado grande.');
          state = text;
          ipcRenderer.send('view:state', text ?? '');
          return value;
        },
      });
    });
    ipcRenderer.on('view:post', (_event, text: string) => {
      if (typeof text === 'string' && text.length <= 512 * 1024) window.postMessage(JSON.parse(text), location.origin);
    });
  }
  window.addEventListener('click', event => {
    const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement);
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const value = anchor.getAttribute('href');
    if (!value || value.startsWith('#')) return;
    event.preventDefault();
    if (event.isTrusted && value.length <= 16384) ipcRenderer.send('view:link', value);
  }, true);
  window.addEventListener('submit', event => event.preventDefault(), true);
}
