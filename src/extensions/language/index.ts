import type { IDisposable } from 'monaco-editor';
import type { ProvidersApi, ProviderSnapshot } from '../../../electron/extensions/domain/providers';
import type { DocumentSyncService } from '../documentSync';
import { ProviderBinding, type MonacoApi } from './binding';
import { primary } from './primary';

class MonacoProviders {
  private state: ProviderSnapshot = { revision: -1, providers: [] };
  private applied = new Map<number, IDisposable>();
  private monaco?: MonacoApi;
  private docs?: DocumentSyncService;
  private api?: ProvidersApi;

  watch(api: ProvidersApi | undefined) {
    if (!api) return;
    this.api = api;
    let active = true;
    const accept = (state: ProviderSnapshot) => {
      if (!active || state.revision <= this.state.revision) return;
      this.state = state;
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
    const live = new Set(this.state.providers.map(entry => entry.key));
    for (const [key, value] of this.applied) {
      if (live.has(key)) continue;
      value.dispose();
      this.applied.delete(key);
    }
    this.api.languages(this.monaco.languages.getLanguages().map(language => language.id));
    for (const entry of this.state.providers) {
      if (this.applied.has(entry.key)) continue;
      const binding = new ProviderBinding(this.monaco, entry, this.api, this.docs);
      try {
        const registration = primary(binding);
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
