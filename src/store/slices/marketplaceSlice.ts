import type { Slice } from '../contract';
import type { MarketplaceSearchResult } from '../../types';
import { searchOpenVsx } from '../../extensions/catalogClient';
import { cleanIpcError } from '../utils/ipcError';

export interface MarketplaceSlice {
  marketplaceQuery: string;
  marketplaceResults: MarketplaceSearchResult;
  marketplaceBusy: boolean;
  marketplaceError: string | null;
  searchMarketplace: (query: string, size?: number, more?: boolean) => Promise<void>;
  clearMarketplace: () => void;
}

const empty = (): MarketplaceSearchResult => ({ total: 0, extensions: [], nextOffset: null });

export const createMarketplaceSlice: Slice<MarketplaceSlice> = (set, get) => {
  let revision = 0;
  return {
    marketplaceQuery: '',
    marketplaceResults: empty(),
    marketplaceBusy: false,
    marketplaceError: null,
    clearMarketplace() {
      revision++;
      set({ marketplaceQuery: '', marketplaceResults: empty(), marketplaceError: null, marketplaceBusy: false });
    },
    async searchMarketplace(value, size = 24, more = false) {
      const query = value.trim();
      const state = get();
      const current = more && state.marketplaceQuery === query ? state.marketplaceResults : null;
      if (current && (state.marketplaceBusy || current.nextOffset === null)) return;
      const request = ++revision;
      set({ marketplaceQuery: query, marketplaceBusy: true, marketplaceError: null, marketplaceResults: current ?? empty() });
      try {
        const results = await searchOpenVsx(query, size, current?.nextOffset ?? 0);
        if (request !== revision) return;
        const entries = new Map((current?.extensions ?? []).map(entry => [entry.id, entry]));
        for (const entry of results.extensions) entries.set(entry.id, entry);
        set({ marketplaceResults: { ...results, extensions: [...entries.values()] } });
      } catch (err) {
        if (request !== revision) return;
        set({ marketplaceError: cleanIpcError((err as Error).message || 'No se pudo buscar en Open VSX.') });
      } finally {
        if (request === revision) set({ marketplaceBusy: false });
      }
    },
  };
};
