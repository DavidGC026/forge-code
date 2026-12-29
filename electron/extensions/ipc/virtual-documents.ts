import type { ExtensionHost } from '../application/ports/extension-host';
import { VirtualDocuments } from '../application/virtual-documents';
import type { EditorRequests } from './editor-requests';

export function virtualDocuments(host: () => ExtensionHost, trusted: () => boolean,
  editor: () => Pick<EditorRequests, 'show'> | undefined) {
  return new VirtualDocuments({
    trusted,
    send: (owner, payload) => host().request('features.event', { name: 'virtual', payload },
      { extensionId: owner, timeoutMs: 9000 }),
    present: (uri, virtual, preserveFocus) =>
      editor()?.show(uri, { virtual, preserveFocus }) ?? Promise.resolve(false),
    adopted(owner, uri, document) {
      void host().request('documents.sync', {
        kind: document ? 'change' : 'close', uri, document,
      }, { extensionId: owner }).catch(() => {});
    },
  });
}
