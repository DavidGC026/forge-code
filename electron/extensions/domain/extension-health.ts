export type IncidentKind = 'restart' | 'disabled' | 'start-failed' | 'isolated';
export type Incident = {
  kind: IncidentKind; generation: number; at: number; id?: string; version?: string;
};
export type HealthLog = {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string; generation: number; at: number; id?: string; version?: string;
};
export type MissingMember = { api: string; calls: number };
export type Observations = {
  id: string; version: string; missing: MissingMember[]; timeouts: number; omitted: number;
};
export type HealthSnapshot = {
  revision: number; apiVersion: string; incidents: Incident[]; logs: HealthLog[];
  entries: Observations[]; dropped: number; persistenceFailed: boolean;
};
export interface HealthApi {
  snapshot(): Promise<HealthSnapshot>;
  onChange(listener: () => void): { dispose(): void };
  clear(): Promise<HealthSnapshot>;
  save(id?: string): Promise<boolean>;
}
