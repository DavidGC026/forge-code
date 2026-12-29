import { caption } from './labels.mjs';
export const activate = context => ({
  renderOutputItem(data, element, signal) {
    if (signal.aborted) return;
    const item = data.json();
    if (item.text === 'vista inválida') throw new Error('Fallo de ensayo');
    const title = document.createElement('strong');
    title.textContent = caption(item);
    title.style.color = '#C5A572';
    const info = document.createElement('p');
    info.textContent = item.text;
    element.append(title, info);
    context.onDidReceiveMessage(message => {
      info.textContent = item.text + ' · ' + message.answer + ' celdas';
      context.postMessage({ kind: 'received', count: message.answer });
    });
    context.postMessage({
      kind: 'ready', caption: title.textContent, mime: data.mime, bytes: data.data().length,
      metadata: data.metadata.test, node: typeof process, electron: typeof window.electronAPI,
    });
  },
});
