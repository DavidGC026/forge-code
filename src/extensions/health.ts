import { runtimeVerdict } from '../../electron/extensions/domain/runtime-evidence';
import { create } from 'zustand';
import { summarizeExtensionRuntime, type ActivationReportLike } from './hostStatus';
import type { InstalledExtension } from '../types';
import type { HealthSnapshot } from '../../electron/extensions/domain/extension-health';

export const useHealthDialog = create<{ open: boolean; id?: string }>(() => ({ open: false }));
export const showHealth = (id?: string) => useHealthDialog.setState({ open: true, id });

export function healthRows(inventory: InstalledExtension[], activation: ActivationReportLike | null, health: HealthSnapshot, stopped: boolean) {
  return inventory.map(item => {
    const runtime = summarizeExtensionRuntime(activation, item.id);
    const match = (source: { id?: string; version?: string }) => source.id === item.id && source.version === item.version;
    const entry = health.entries.find(match);
    const missing = entry?.missing ?? [];
    const isolated = health.incidents.filter(match).length;
    const pending = item.compatibility.pendingContributions;
    const incomplete = item.compatibility.blockers.filter(b => b.kind === 'contribution-load-failed');
    const target = item.placement?.target;
    const state = !item.enabled ? 'Deshabilitada' : target === 'blocked' ? 'Bloqueada' :
      target === 'declarative' ? 'Declarativa' : stopped ? 'Proceso detenido' : runtime.state === 'failed' ? 'Falló' :
        runtime.state === 'active' ? 'Activa' : 'En espera';
    const areas = health.activity.find(match)?.areas ?? [];
    const verdict = runtimeVerdict({ enabled: item.enabled, target, stopped, active: runtime.state === 'active',
      failed: runtime.state === 'failed', incidents: !!(missing.length || entry?.timeouts), areas });
    const attention = !!(verdict === 'limited' || isolated || missing.length || entry?.timeouts || pending.length || incomplete.length ||
      runtime.error || state === 'Proceso detenido' || (item.enabled && target === 'blocked'));
    return { item, runtime, target, areas, verdict, entry, missing, pending, incomplete, attention, state, isolated };
  }).sort((a, b) => Number(b.attention) - Number(a.attention) || a.item.id.localeCompare(b.item.id));
}
export type HealthRow = ReturnType<typeof healthRows>[number];
