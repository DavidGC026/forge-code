import { useState } from 'react';

type Props = { label: string; icon?: string | null; large?: boolean };

export function ExtensionIcon({ label, icon, large = false }: Props) {
  const [failed, setFailed] = useState<string>();
  const initial = label.trim().charAt(0).toUpperCase() || '?';
  const size = large ? 'h-14 w-14 text-[26px] rounded-lg' : 'h-8 w-8 text-[15px] rounded';
  const hue = ['text-forge-gold', 'text-rose-300', 'text-teal-300', 'text-sky-300'][initial.charCodeAt(0) % 4];
  return <span aria-hidden className={size + ' inline-flex shrink-0 items-center justify-center overflow-hidden ' +
    'border border-forge-border bg-forge-input/80 font-medium ' + hue}>
    {icon && icon !== failed
      ? <img loading="lazy" referrerPolicy="no-referrer" src={icon} alt="" className="w-full h-full object-contain" onError={() => setFailed(icon)} />
      : initial}
  </span>;
}

export const count = new Intl.NumberFormat('es-MX', { notation: 'compact', maximumFractionDigits: 1 });
export const tool = 'shrink-0 inline-flex h-6 min-w-6 px-1 justify-center items-center gap-1 rounded text-forge-text-dim ' +
  'hover:text-forge-text-strong hover:bg-white/[.08] disabled:opacity-50 focus-visible:outline-forge-accent';
export const action = 'inline-flex items-center justify-center gap-1.5 rounded bg-forge-input px-2.5 py-1.5 text-[12px] ' +
  'text-forge-text hover:bg-white/[.08] disabled:opacity-50 focus-visible:outline-forge-accent';
export const primary = 'inline-flex items-center justify-center gap-1.5 rounded bg-forge-accent/15 px-2.5 py-1.5 text-[12px] ' +
  'text-rose-300 hover:bg-forge-accent/25 disabled:opacity-50 focus-visible:outline-forge-accent';
