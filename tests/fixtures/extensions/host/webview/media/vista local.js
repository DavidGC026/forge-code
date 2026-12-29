'use strict';
const api = acquireVsCodeApi();
const count = (api.getState()?.count || 0) + 1;
const base = document.currentScript.src;
api.setState({ count });
let single = false;
try { acquireVsCodeApi(); } catch { single = true; }
const output = document.querySelector('output');
output.textContent = 'Visita ' + count;
window.addEventListener('message', event => api.postMessage({ kind: 'echo', value: event.data }));
async function canRead(url) {
  try { return (await fetch(url)).ok; } catch { return false; }
}
void (async () => {
  const own = await canRead(new URL('muestra.json', base));
  const outside = await canRead(new URL('../package.json', base));
  const network = await canRead('https://example.invalid/');
  api.postMessage({
    kind: 'ready', count, single, own, outside, network,
    origin: location.protocol, isolated: top === window && !window.opener && !window.electronAPI &&
      typeof require === 'undefined' && typeof process === 'undefined' && !document.querySelector('[role=tablist]'),
    nonce: window.authorized === true && !window.unapproved,
  });
})();
