import type { PackageSource, UpdateChannel } from './catalog';

export type UpdateMode = 'manual' | 'notify' | 'automatic';
export type UpdatePolicy = { channel: UpdateChannel; paused: boolean };
export type UpdateSettings = { mode: UpdateMode; paused: boolean };
export type UpdateInfo = { id: string; installedVersion: string; latestVersion: string };
export type UpdateProblem = { id: string; message: string };
export type UpdateSnapshot = UpdateSettings & {
  revision: number;
  checking: boolean;
  checkedAt: number | null;
  checkedCount: number;
  available: UpdateInfo[];
  staged: UpdateInfo[];
  applied: UpdateInfo[];
  problems: UpdateProblem[];
  policies: Record<string, UpdatePolicy>;
};
export type UpdateRequest =
  | { action: 'check' }
  | { action: 'settings'; mode: UpdateMode; paused: boolean }
  | { action: 'policy'; id: string; channel: UpdateChannel; paused: boolean };
export type UpdateApi = {
  snapshot(): Promise<UpdateSnapshot>;
  request(query: UpdateRequest): Promise<UpdateSnapshot>;
  onChange(callback: (snapshot: UpdateSnapshot) => void): { dispose(): void };
};

export type PendingUpdate = UpdateInfo & {
  source: Extract<PackageSource, { kind: 'open-vsx' }>;
  channel: UpdateChannel;
  sha256: string;
  installedSha256: string;
  savedAt: number;
};

export function updateMode(value: unknown): value is UpdateMode {
  return value === 'manual' || value === 'notify' || value === 'automatic';
}

export function readPolicy(value: unknown): UpdatePolicy | undefined {
  const policy = value as UpdatePolicy;
  if (policy && (policy.channel === 'preview' || policy.channel === 'stable') && typeof policy.paused === 'boolean')
    return { channel: policy.channel, paused: policy.paused };
}

export function policyFor(record: { source?: PackageSource; updatePolicy?: UpdatePolicy }): UpdatePolicy {
  const preview = record.source?.kind === 'open-vsx' && record.source.preRelease;
  return readPolicy(record.updatePolicy) ?? { channel: preview ? 'preview' : 'stable', paused: false };
}

export const defaultUpdates = (): UpdateSnapshot => ({
  mode: 'manual', paused: false, checking: false, revision: 0, checkedAt: null, checkedCount: 0,
  policies: {}, staged: [], applied: [], available: [], problems: [],
});
