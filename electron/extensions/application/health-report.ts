import { runtimeVerdict } from '../domain/runtime-evidence';
import type { HealthSnapshot, HostResources } from '../domain/extension-health';
import type { InstalledExtensionPayload } from '../domain/extension-dto';
import type { ExtensionHostState } from './ports/extension-host';
import type { ActivationMetric, ActivationFailure } from './extension-activation-service';
import { catalogVersion, extensionId } from '../domain/catalog';

export type ReportContext = {
  forgeVersion: string; host: ExtensionHostState; safeMode: boolean;
  installed: InstalledExtensionPayload[];
  activation: { metrics: ActivationMetric[]; failures: ActivationFailure[] };
};

/** Construct the file from a fixed list of fields. Messages, argument
 * values, paths, activation triggers, dynamic JS keys, settings, extension
 * output and the name of the active profile stay out of the export. */
export function healthReport(health: HealthSnapshot, context: ReportContext, selected?: string, resources?: HostResources | null) {
  const { host, safeMode, activation } = context;
  const included = context.installed.filter(item => selected === undefined || item.id === selected);
  if (selected !== undefined && included.length !== 1) throw new Error('La extensión ya no está instalada.');
  const ids = new Set(included.map(item => item.id));
  return {
    schema: 1, generatedAt: new Date().toISOString(), forgeVersion: context.forgeVersion,
    apiVersion: health.apiVersion, platform: process.platform, arch: process.arch, safeMode,
    host: { status: host.status, generation: host.generation, restartsInWindow: host.restartsInWindow,
      dropped: health.dropped, ...(resources && !selected ? { localProcess: {
        at: resources.at, cpuPercent: resources.cpuPercent, workingSetKiB: resources.workingSetKiB,
      } } : {}) },
    incidents: health.incidents.filter(entry => !entry.id || ids.has(entry.id)).map(item => ({
      generation: item.generation, at: item.at, kind: item.kind,
      ...(item.id ? { id: extensionId(item.id), version: catalogVersion(item.version) ? item.version : null } : {}),
    })),
    packages: included.map(item => {
      const entry = health.entries.find(e => e.id === item.id && e.version === item.version);
      const last = activation.metrics.filter(m => m.id === item.id).at(-1);
      const failure = activation.failures.filter(f => f.id === item.id).at(-1);
      const activity = health.activity.find(e => e.id === item.id && e.version === item.version)?.areas ?? [];
      const verdict = runtimeVerdict({
        enabled: item.enabled, target: item.placement?.target, stopped: host.status !== 'running',
        active: !!last, failed: !!failure && (!last || failure.at >= last.at),
        incidents: !!(entry?.missing.length || entry?.timeouts), areas: activity,
      });
      const { supportedContributions, pendingContributions, blockers } = item.compatibility;
      const logs = health.logs.filter(line => line.id === item.id && line.version === item.version);
      return {
        id: extensionId(item.id), version: catalogVersion(item.version) ? item.version : null,
        verdict, activity: activity.map(({ area, completed, failed }) => ({ area, completed, failed })),
        enabled: item.enabled, target: item.placement?.target, limited: item.placement?.limited === true,
        supportedContributions: supportedContributions.length, pendingContributions: pendingContributions.length,
        incompleteContributions: blockers.filter(b => b.kind === 'contribution-load-failed').length,
        lastActivationMs: last?.durationMs ?? null, activationFailures: activation.failures.filter(f => f.id === item.id).length,
        timeouts: entry?.timeouts ?? 0, missingMembers: entry?.missing.length ?? 0,
        unsupportedCalls: entry?.missing.reduce((n, m) => n + m.calls, entry.omitted) ?? 0,
        logRecords: logs.length, errorRecords: logs.filter(log => log.level === 'error').length,
      };
    }),
  };
}
