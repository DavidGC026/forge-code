import { useState } from 'react';

type Props = { label: string; icon?: string | null; large?: boolean };

export function ExtensionIcon({ label, icon, large = false }: Props) {
  const [failed, setFailed] = useState<string>();
  const initial = label.trim().charAt(0).toUpperCase() || '?';
  const size = large ? 'h-14 w-14 text-[26px] rounded-lg' : 'h-8 w-8 text-[15px] rounded';
  const hue = ['text-forge-gold', 'text-forge-danger', 'text-forge-success', 'text-forge-info'][initial.charCodeAt(0) % 4];
  return <span aria-hidden className={size + ' inline-flex shrink-0 items-center justify-center overflow-hidden ' +
    'border border-forge-border bg-forge-input/80 font-medium ' + hue}>
    {icon && icon !== failed
      ? <img loading="lazy" referrerPolicy="no-referrer" src={icon} alt="" className="w-full h-full object-contain" onError={() => setFailed(icon)} />
      : initial}
  </span>;
}

export const count = new Intl.NumberFormat('es-MX', { notation: 'compact', maximumFractionDigits: 1 });
export const tool = 'shrink-0 inline-flex h-6 min-w-6 px-1 justify-center items-center gap-1 rounded text-forge-text-dim ' +
  'hover:text-forge-accent hover:bg-forge-accent/10 disabled:opacity-50 focus-visible:outline-forge-accent';
export const action = 'inline-flex items-center justify-center gap-1.5 rounded-full border border-forge-gold/25 bg-forge-raised/60 px-3 py-1.5 text-[12px] ' +
  'text-forge-text hover:border-forge-accent/60 hover:bg-forge-accent/10 hover:text-forge-accent disabled:opacity-50 focus-visible:outline-forge-accent';
export const primary = 'inline-flex items-center justify-center gap-1.5 rounded-full bg-forge-accent px-3 py-1.5 text-[12px] font-semibold ' +
  'text-forge-ink hover:bg-forge-wash disabled:opacity-50 focus-visible:outline-forge-accent';
