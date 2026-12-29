import { viewToken, viewType, webJSON, viewLimits, type WebDetails, type WebResolution } from '../extensions/domain/webviews';
import { CancellationTokenSource, Disposable, EventEmitter, type CancellationToken } from './vscode-api/primitives';
import type { Panel } from './webviews';

type PanelOptions = { retainContextWhenHidden?: boolean };
type Create = (owner: string, request: WebResolution, options: PanelOptions) => Promise<Panel>;
type Serializer = {
  deserializeWebviewPanel(panel: Panel['panel'], state: unknown): unknown;
};
type SidebarProvider = {
  resolveWebviewView(view: ReturnType<typeof sidebar>, context: { state: unknown }, token: CancellationToken): unknown;
};
type Registration = {
  provider: SidebarProvider; options: PanelOptions; entries: Set<Panel>; dispose(): void;
};

function sidebar(entry: Panel, title: string) {
  const { panel } = entry;
  let description: string | undefined;
  let badge: WebDetails['badge'];
  const changed = new EventEmitter<void>();
  panel.onDidChangeViewState(() => changed.fire());
  panel.onDidDispose(() => changed.dispose());
  return {
    webview: panel.webview, viewType: panel.viewType,
    get visible() { return panel.visible; },
    get title() { return panel.title; },
    set title(value: string | undefined) { panel.title = value || title; },
    get description() { return description; },
    set description(value: string | undefined) {
      description = value;
      entry.details({ description, badge });
    },
    get badge() { return badge; },
    set badge(value: WebDetails['badge']) {
      badge = value;
      entry.details({ description, badge });
    },
    onDidChangeVisibility: changed.event, onDidDispose: panel.onDidDispose,
    show: (preserveFocus = false) => panel.reveal(undefined, preserveFocus),
  };
}

export class WebviewProviders {
  private serializers = new Map<string, Map<string, Serializer>>();
  private views = new Map<string, Map<string, Registration>>();
  constructor(private create: Create) {}

  api(owner: string) {
    return {
      registerWebviewPanelSerializer: (type: string, provider: Serializer) => {
        const owned = this.serializers.get(owner) ?? new Map<string, Serializer>();
        if (!viewType(type) || owned.has(type) || owned.size >= 64 || typeof provider?.deserializeWebviewPanel !== 'function')
          throw new TypeError('Serializador de panel no válido o duplicado.');
        owned.set(type, provider);
        this.serializers.set(owner, owned);
        return new Disposable(() => { if (owned.get(type) === provider) owned.delete(type); });
      },
      registerWebviewViewProvider: (type: string, provider: SidebarProvider, options?: { webviewOptions?: PanelOptions }) => {
        const owned = this.views.get(owner) ?? new Map<string, Registration>();
        if (!viewType(type) || owned.has(type) || owned.size >= 64 || typeof provider?.resolveWebviewView !== 'function')
          throw new TypeError('Proveedor de vista no válido o duplicado.');
        const entry: Registration = {
          provider, options: { retainContextWhenHidden: options?.webviewOptions?.retainContextWhenHidden === true },
          entries: new Set(), dispose() {
            if (owned.get(type) !== entry) return;
            owned.delete(type);
            for (const panel of entry.entries) panel.panel.dispose();
          },
        };
        owned.set(type, entry);
        this.views.set(owner, owned);
        return new Disposable(entry.dispose);
      },
    };
  }

  async resolve(owner: string, request: WebResolution) {
    if (!viewToken(request.token) || !viewType(request.type) ||
      (request.state !== undefined && !webJSON(request.state, viewLimits.state))) return false;
    if (request.role === 'panel') {
      const serializers = this.serializers.get(owner);
      const serializer = serializers?.get(request.type);
      if (!serializer) return false;
      let entry: Panel | undefined;
      try {
        entry = await this.create(owner, request, {});
        if (this.serializers.get(owner)?.get(request.type) !== serializer) {
          entry.panel.dispose();
          return false;
        }
        await serializer.deserializeWebviewPanel(entry.panel, request.state ? JSON.parse(request.state) : undefined);
        return await entry.flush();
      } catch { entry?.panel.dispose(); return false; }
    }
    if (request.role !== 'sidebar') return false;
    const registration = this.views.get(owner)?.get(request.type);
    if (!registration) return false;
    const source = new CancellationTokenSource();
    let entry: Panel | undefined;
    try {
      entry = await this.create(owner, request, registration.options);
      if (this.views.get(owner)?.get(request.type) !== registration) {
        entry.panel.dispose();
        return false;
      }
      registration.entries.add(entry);
      entry.panel.onDidDispose(() => {
        registration.entries.delete(entry!);
        source.cancel();
      });
      const state = request.state ? JSON.parse(request.state) : undefined;
      await registration.provider.resolveWebviewView(sidebar(entry, request.title), { state }, source.token);
      await entry.flush();
      return !source.token.isCancellationRequested;
    } catch {
      entry?.panel.dispose();
      return false;
    } finally { source.dispose(); }
  }

  release(owner?: string) {
    if (owner) this.serializers.delete(owner);
    else this.serializers.clear();
    for (const [id, registrations] of this.views) {
      if (owner && id !== owner) continue;
      for (const registration of registrations.values()) registration.dispose();
      this.views.delete(id);
    }
  }
}
