import type { HostResources } from '../domain/extension-health';

interface ProcessMetric {
  pid: number;
  creationTime: number;
  type: string;
  cpu: { percentCPUUsage: number };
  memory: { workingSetSize: number };
}

/** Electron measures CPU between consecutive calls for the entire app.
 * Share that sampling interval across windows but disclose only the local
 * utility process selected by main. No polling outside the inspector. */
export class HostMetrics {
  private last = -Infinity;
  private records = new Map<number, HostResources & { started: number }>();

  constructor(private read: () => ProcessMetric[], private clock = Date.now) {}

  sample(pid?: number): HostResources | null {
    if (!pid || !Number.isSafeInteger(pid) || pid <= 0) return null;
    const at = this.clock();
    const delta = at - this.last;
    if (delta < 0 || delta >= 1000) {
      const previous = this.records;
      this.records = new Map();
      this.last = at;
      try {
        for (const metric of this.read()) {
          if (metric.type !== 'Utility') continue;
          const started = metric.creationTime;
          const cpu = metric.cpu?.percentCPUUsage;
          const ram = metric.memory?.workingSetSize;
          if (!Number.isFinite(started) || !Number.isSafeInteger(ram) || ram <= 0) continue;
          const paired = delta >= 1000 && delta <= 10000 && previous.get(metric.pid)?.started === started;
          this.records.set(metric.pid, { at, started, workingSetKiB: ram, cpuPercent:
            paired && Number.isFinite(cpu) && cpu >= 0 && cpu <= 100 ? Math.round(cpu * 10) / 10 : null });
        }
      } catch { this.records.clear(); }
    }
    const match = this.records.get(pid);
    if (!match) return null;
    return { at: match.at, cpuPercent: match.cpuPercent, workingSetKiB: match.workingSetKiB };
  }
}
