import type { IDisposable } from 'monaco-editor';
import type { ProvidersApi, ProviderSnapshot } from '../../../electron/extensions/domain/providers';
import type { DocumentSyncService } from '../documentSync';
import { ProviderBinding, type MonacoApi } from './binding';
import { enabledProviders, formatterOwners } from './formatters';
import { codeActions } from './actions';
import { primary } from './primary';

class MonacoProviders {
  private state: ProviderSnapshot = { revision: -1, providers: [] };
  private applied = new Map<number, IDisposable>();
  private monaco?: MonacoApi;
  private docs?: DocumentSyncService;
  private api?: ProvidersApi;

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

  watch(api: ProvidersApi | undefined) {
    if (!api) return;
    this.api = api;
    let active = true;
    const accept = (state: ProviderSnapshot) => {
      if (!active || state.revision <= this.state.revision) return;
      this.state = state;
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
    if (this.monaco !== monaco) this.clear();
    this.monaco = monaco;
    this.docs = docs;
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
        const registration = primary(binding) ?? codeActions(binding);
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
