export type UpdateChannel = 'stable' | 'preview';
export type CatalogChoice = { version?: string; channel?: UpdateChannel };
export type CatalogVersion = {
  version: string; targetPlatform: string; preRelease: boolean; engine: string | null;
  compatible: boolean; available: boolean; timestamp: string | null;
};
export type PackageSource = { kind: 'local' } | {
  kind: 'open-vsx'; targetPlatform: string; preRelease: boolean;
  verification: 'signature' | 'sha256' | 'unverified';
};

export function extensionId(value: unknown): string | null {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return id.length <= 200 && /^[a-z0-9][\w.-]*\.[a-z0-9][\w-]*$/.test(id) && !id.includes('..') ? id : null;
}

export function catalogVersion(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 &&
    /^\d+(?:\.\d+)*(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?$/.test(value);
}

export function catalogChoice(value: unknown): CatalogChoice {
  if (value === undefined) return {};
  const body = value as CatalogChoice;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      (body.channel !== undefined && body.channel !== 'stable' && body.channel !== 'preview') ||
      (body.version !== undefined && !catalogVersion(body.version))) {
    throw new Error('Versión o canal de extensión inválido.');
  }
  return { channel: body.channel, version: body.version };
}

export function packageSource(input: unknown): PackageSource | undefined {
  const source = input as PackageSource;
  if (source?.kind === 'local') return { kind: 'local' };
  if (source?.kind === 'open-vsx' && typeof source.targetPlatform === 'string' &&
    /^[a-z][a-z0-9-]{1,32}$/.test(source.targetPlatform) && typeof source.preRelease === 'boolean' &&
    ['signature', 'sha256', 'unverified'].includes(source.verification)) {
    const { targetPlatform, preRelease, verification } = source;
    return { kind: 'open-vsx', targetPlatform, preRelease, verification };
  }
}
