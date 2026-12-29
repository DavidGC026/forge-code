import { contentScheme, virtualLimits, virtualScheme, type VirtualEvent, type VirtualUpdate } from '../extensions/domain/virtual-documents';
import { asExtension } from './owner';
import type { FeaturePorts } from './feature-ports';
import { CancellationTokenSource, Disposable, type Event, Uri } from './vscode-api/primitives';
import { resourcePath, resourceUri } from './vscode-api/resource-uri';

type Provider = {
  provideTextDocumentContent(uri: Uri, token: CancellationTokenSource['token']): unknown;
  onDidChange?: Event<Uri>;
};
type Registration = {
  owner: string; scheme: string; provider: Provider; pending: Map<number, CancellationTokenSource>;
  changes?: { dispose(): unknown };
};

export class HostVirtualDocuments {
  private entries = new Map<number, Registration>();
  private sequence = 0;
  constructor(private ports: FeaturePorts) {}

  private send(owner: string, data: VirtualUpdate) {
    void this.ports.send(owner, 'virtual', data).then(accepted => {
      if (!accepted && data.action === 'register' && this.entries.has(data.id)) {
        this.drop(data.id, false);
        this.ports.warn(owner, 'No se pudo registrar el esquema ' + data.scheme + '.');
      }
    }).catch(() => {
      if (data.action === 'register') this.drop(data.id, false);
    });
  }

  workspace(owner: string) {
    return {
      registerTextDocumentContentProvider: (name: string, provider: Provider) => {
        const scheme = typeof name === 'string' && name.toLowerCase();
        if (!contentScheme(scheme) || typeof provider?.provideTextDocumentContent !== 'function' ||
          this.entries.size >= virtualLimits.providers) throw new Error('Esquema o proveedor de texto no permitido.');
        const id = ++this.sequence;
        const entry: Registration = { owner, scheme, provider, pending: new Map() };
        entry.changes = provider.onDidChange?.(target => {
          if (!(target instanceof Uri) || this.entries.get(id) !== entry) return;
          const uri = resourcePath(target);
          if (virtualScheme(uri) === scheme) this.send(owner, { id, action: 'change', uri });
        });
        this.entries.set(id, entry);
        this.send(owner, { id, action: 'register', scheme });
        return new Disposable(() => this.drop(id, true));
      },
    };
  }

  async accept(owner: string, event: VirtualEvent) {
    const entry = this.entries.get(event?.id);
    if (!entry || entry.owner !== owner || !Number.isSafeInteger(event.ticket) || event.ticket < 1) return null;
    if (event.action === 'cancel') {
      entry.pending.get(event.ticket)?.cancel();
      return true;
    }
    if (event.action !== 'provide' || virtualScheme(event.uri) !== entry.scheme ||
        entry.pending.size >= virtualLimits.documents || entry.pending.has(event.ticket)) return null;
    const source = new CancellationTokenSource();
    entry.pending.set(event.ticket, source);
    try {
      const target = resourceUri(event.uri);
      const result = await asExtension(owner, () => entry.provider.provideTextDocumentContent(target, source.token));
      if (source.token.isCancellationRequested || typeof result !== 'string') return null;
      if (result.length > virtualLimits.characters) throw new Error('El documento virtual supera el límite de texto.');
      return result;
    } finally {
      entry.pending.delete(event.ticket);
      source.dispose();
    }
  }

  private drop(id: number, notify: boolean) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    if (notify) this.send(entry.owner, { id, action: 'dispose' });
    for (const source of entry.pending.values()) source.cancel();
    try { entry.changes?.dispose(); } catch { this.ports.warn(entry.owner, 'Falló la desconexión del proveedor de texto.'); }
  }

  release(owner?: string) {
    for (const [id, entry] of this.entries) if (!owner || entry.owner === owner) this.drop(id, !!owner);
  }
}
