import type { IDisposable } from 'monaco-editor';
import type { ProvidersApi, ProviderSnapshot } from '../../../electron/extensions/domain/providers';
import type { DocumentSyncService } from '../documentSync';
import { navigation, type OpenTarget } from './navigation';
import { nextTicket, ProviderBinding, type MonacoApi } from './binding';
import { enabledProviders, formatterOwners } from './formatters';
import { codeActions } from './actions';
import { documentFeatures } from './documentFeatures';
import { renames } from './rename';
import type { SemanticPalette } from '../themePalette';
import { semantics } from './semantics';
import { pastes } from './paste';
import { primary } from './primary';

class MonacoProviders {
  private state: ProviderSnapshot = { revision: -1, providers: [] };
  private applied = new Map<number, IDisposable>();
  private monaco?: MonacoApi;
  private docs?: DocumentSyncService;
  private api?: ProvidersApi;
  private open?: OpenTarget;
  private revision = 0;
  private outlineListeners = new Set<() => void>();
  outlineRevision = () => this.revision;
  subscribeOutline = (listener: () => void) => {
    this.outlineListeners.add(listener);
    return () => { this.outlineListeners.delete(listener); };
  };

  private refreshOutline() {
    this.revision++;
    this.outlineListeners.forEach(listener => listener());
  }

  symbols(uri: string, content: string, signal: AbortSignal) {
    const api = this.api;
    const providers = this.state.providers.filter(entry => entry.kind === 'symbols');
    if (!api || !providers.length || signal.aborted) return [];
    const version = this.docs?.revisionFor(uri, content);
    if (version === undefined) return [];
    return providers.slice(0, 32).map(async entry => {
      const requestId = nextTicket();
      const cancel = () => api.cancel(requestId);
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const reply = await api.provide({ key: entry.key, requestId, uri, version, input: {} });
        return reply?.kind === 'symbols' && !signal.aborted ? reply.value : [];
      } catch { return []; }
      finally { signal.removeEventListener('abort', cancel); }
    });
  }

  private palette: SemanticPalette = { enabled: true, choices: [] };
  setSemanticPalette(palette: SemanticPalette) {
    if (JSON.stringify(this.palette) === JSON.stringify(palette)) return;
    this.palette = palette;
    for (const { key, legend } of this.state.providers) {
      if (!legend) continue;
      this.applied.get(key)?.dispose();
      this.applied.delete(key);
    }
    this.sync();
  }

  private choice = 'auto';
  private owners: string[] = [];
  private subscribers = new Set<() => void>();

  getFormatters = () => this.owners;
  subscribeFormatters = (listener: () => void) => {
    this.subscribers.add(listener);
    return () => { this.subscribers.delete(listener); };
  };

  setFormatter(id: string) {
    if (this.choice === id) return;
    this.choice = id;
    this.sync();
  }

  watch(api: ProvidersApi | undefined, open?: OpenTarget) {
    if (!api) return;
    this.api = api;
    this.open = open;
    let active = true;
    const accept = (state: ProviderSnapshot) => {
      if (!active || state.revision <= this.state.revision) return;
      const symbolKeys = (s: ProviderSnapshot) => s.providers.filter(p => p.kind === 'symbols').map(p => p.key).join(',');
      const refresh = symbolKeys(state) !== symbolKeys(this.state);
      this.state = state;
      if (refresh) this.refreshOutline();
      const owners = formatterOwners(state.providers);
      if (owners.join('\n') !== this.owners.join('\n')) {
        this.owners = owners;
        this.subscribers.forEach(listener => listener());
      }
      this.sync();
    };
    const subscription = api.onChange(accept);
    void api.snapshot().then(accept).catch(() => undefined);
    this.sync();
    return () => {
      active = false;
      subscription.dispose();
      this.api = undefined;
      this.clear();
    };
  }

  attach(monaco: MonacoApi, docs: DocumentSyncService) {
    const first = this.monaco !== monaco;
    if (first) this.clear();
    this.monaco = monaco;
    this.docs = docs;
    if (first) this.refreshOutline();
    this.sync();
  }

  private clear() {
    for (const item of this.applied.values()) item.dispose();
    this.applied.clear();
  }

  private sync() {
    if (!this.api || !this.monaco || !this.docs) return;
    const entries = enabledProviders(this.state.providers, this.choice);
    const live = new Set(entries.map(entry => entry.key));
    for (const [key, value] of this.applied) {
      if (live.has(key)) continue;
      value.dispose();
      this.applied.delete(key);
    }
    this.api.languages(this.monaco.languages.getLanguages().map(language => language.id));
    for (const entry of entries) {
      if (this.applied.has(entry.key)) continue;
      const binding = new ProviderBinding(this.monaco, entry, this.api, this.docs);
      try {
        const registration = primary(binding) ?? pastes.register(binding) ?? codeActions(binding) ?? renames.register(binding)
          ?? semantics(binding, this.palette) ?? documentFeatures(binding, this.open) ?? navigation(binding, this.open);
        if (!registration) { binding.dispose(); continue; }
        this.applied.set(entry.key, { dispose() {
          binding.dispose();
          registration.dispose();
        } });
      } catch {
        binding.dispose();
        console.warn('[forge:ext] No se pudo registrar el proveedor', entry.kind, entry.owner);
      }
    }
  }
}

export const monacoProviders = new MonacoProviders();
