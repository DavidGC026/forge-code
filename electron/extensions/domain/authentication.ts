export type AuthProvider = { id: string; label: string };
export type RegisteredAuth = AuthProvider & { key: number; owner: string; registration: number };
export type AuthRegistration = AuthProvider & { registration: number; register: boolean };
export type AuthChoice = {
  id: string; registration: number; scopes: string[]; labels: string[];
  intent: 'share' | 'create' | 'remove'; detail?: string;
};
export type ManageAuth = { key: number; action: 'signOut' | 'forget' };
export type HostManageAuth = Pick<RegisteredAuth, 'id' | 'registration'> & Pick<ManageAuth, 'action'>;
export type AuthSnapshot = { revision: number; providers: AuthProviderView[] };
export type AuthProviderView = Omit<RegisteredAuth, 'registration'>;
export type AuthApi = {
  snapshot(): Promise<AuthSnapshot>;
  onChange(callback: (snapshot: AuthSnapshot) => void): { dispose(): void };
  request(query: ManageAuth): Promise<boolean>;
};

export const validProvider = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
export const authText = (label: unknown, max = 96) =>
  typeof label === 'string' ? label.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, max) : '';

export function readAuthProviders(value: unknown): AuthProvider[] {
  const items = new Map<string, AuthProvider>();
  if (Array.isArray(value)) for (const provider of value) {
    if (!validProvider(provider?.id) || items.has(provider.id)) continue;
    const label = authText(provider.label);
    if (label) items.set(provider.id, { id: provider.id, label });
    if (items.size >= 32) break;
  }
  return [...items.values()];
}

export function authScopes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 32 ||
      !value.every(scope => typeof scope === 'string' && scope && authText(scope, 256) === scope)) return null;
  const list = [...new Set<string>(value)].sort();
  return list.join(' ').length > 1024 ? null : list;
}
