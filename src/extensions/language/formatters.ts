import type { RegisteredProvider } from '../../../electron/extensions/domain/providers';

const isFormatter = ({ kind }: RegisteredProvider) =>
  kind === 'format' || kind === 'rangeFormat' || kind === 'typeFormat';

export function formatterOwners(providers: RegisteredProvider[]) {
  return [...new Set(providers.filter(isFormatter).map(p => p.owner))].sort();
}

export function enabledProviders(providers: RegisteredProvider[], choice: string) {
  if (choice === 'auto') return providers;
  return providers.filter(entry => !isFormatter(entry) || entry.owner === choice);
}
