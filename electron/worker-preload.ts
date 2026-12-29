/// <reference lib="dom" />
import { ipcRenderer } from 'electron';

// This page is blank. Only the worker sees the extension's code. The port
// is private to this preload and the worker bootstrap, never the page.
if (process.isMainFrame && location.protocol === 'forge-worker:') {
  const worker = new Worker('/runtime.js', { name: 'Forge Extension' });
  const { port1, port2 } = new MessageChannel();
  const fail = () => ipcRenderer.send('worker:error');
  worker.onerror = fail;
  worker.onmessageerror = fail;
  port1.onmessageerror = fail;
  port1.onmessage = event => ipcRenderer.send('worker:message', event.data);
  ipcRenderer.on('worker:dispatch', (_event, data) => port1.postMessage(data));
  worker.postMessage(null, [port2]);
  ipcRenderer.send('worker:ready');
  addEventListener('unload', () => { port1.close(); worker.terminate(); }, { once: true });
}
