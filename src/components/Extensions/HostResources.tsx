import { useEffect, useState } from 'react';
import type { HostResources as Sample } from '../../../electron/extensions/domain/extension-health';

function Trend({ points, unit }: { points: number[]; unit: string }) {
  if (points.length < 2) return null;
  const max = Math.max(1, ...points);
  const path = points.map((value, index) => [index * 2 + 60 - points.length * 2, 16 - 14 * value / max].join(',')).join(' ');
  return <span title={'Máximo visible · ' + max.toFixed(1) + unit}>
    <svg viewBox="0 0 60 18" width="60" height="18" aria-hidden="true">
      <path d="M0 16H60" stroke="currentColor" opacity=".2"/>
      <polyline points={path} stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinejoin="round"/>
    </svg>
  </span>;
}

/** Mounted only while the inspector is visible. Child language servers,
 * remote processes and workers are outside this sample. */
export default function HostResources({ generation }: { generation?: number }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setSamples([]);
    const refresh = async () => {
      const point = await window.electronAPI.ext.health.resources().catch(() => null);
      if (!active) return;
      setSamples(prev => !point ? [] : point.at === prev[prev.length - 1]?.at ? prev :
        point.cpuPercent === null ? [point] : [...prev.slice(-29), point]);
      timer = setTimeout(refresh, 2000);
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [generation]);
  const latest = samples[samples.length - 1];
  if (!latest) return null;
  return <div className="flex flex-wrap gap-x-5 gap-y-1 items-center text-[11px] text-forge-text-dim tabular-nums"
    title="Muestra del proceso Node de esta ventana cada dos segundos. Excluye workers, procesos remotos y servidores externos.">
    <span>Host local compartido</span>
    <span className="flex gap-2 items-center">CPU
      <strong className="font-medium text-forge-text-strong">{latest.cpuPercent === null ? 'Midiendo…' : latest.cpuPercent.toFixed(1) + '%'}</strong>
      <Trend points={samples.flatMap(s => s.cpuPercent === null ? [] : [s.cpuPercent])} unit="%"/>
    </span>
    <span className="flex gap-2 items-center">RAM
      <strong className="font-medium text-forge-text-strong">{(latest.workingSetKiB / 1024).toFixed(1)} MiB</strong>
      <Trend points={samples.map(s => s.workingSetKiB / 1024)} unit=" MiB"/>
    </span>
  </div>;
}
