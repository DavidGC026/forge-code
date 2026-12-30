import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { debugControl } from '../../extensions/debug';
import type { DebugScope, DebugValue } from '../../../electron/extensions/domain/debug-session';

function Variable({ row, level = 0, initial }: { row: DebugValue; level?: number; initial?: DebugValue[] }) {
  const [open, expand] = useState(!!initial?.length);
  const [children, setChildren] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const expandable = !!row.ref && level < 12;
  const Arrow = open ? ChevronDown : ChevronRight;
  const toggle = async () => {
    if (!expandable || busy) return;
    expand(!open);
    if (children || open) return;
    setBusy(true);
    const result = await debugControl({ action: 'variables', id: row.ref });
    if (Array.isArray(result)) setChildren(result);
    setError(!Array.isArray(result));
    setBusy(false);
  };
  const Row = expandable ? 'button' : 'div';
  return <li>
    <Row aria-expanded={expandable ? open : undefined}
      aria-label={expandable ? (open ? 'Contraer ' : 'Expandir ') + row.name : undefined}
      title={[row.name, row.type, row.value].filter(Boolean).join(' · ')}
      onClick={expandable ? () => void toggle() : undefined}
      className="flex items-center gap-1 min-w-0 w-full text-left py-0.5 rounded enabled:hover:bg-forge-wash/5"
      style={{ paddingLeft: Math.min(level, 8) * 9 }}>
      {expandable ? <Arrow size={12} className="shrink-0" /> : <span className="w-3 shrink-0" />}
      <span className={'truncate ' + (level ? 'font-mono text-forge-gold' : 'text-forge-text-strong')}>{row.name}</span>
      {!!row.value && <code className="truncate flex-1 text-forge-text/90">= {row.value}</code>}
      {busy && <span>…</span>}
    </Row>
    {open && error && <span className="pl-4 text-forge-gold">No se pudieron leer los valores.</span>}
    {open && children && <ul>
      {children.map((value, i) => <Variable key={i} row={value} level={level + 1} />)}
      {!children.length && <li className="pl-4 text-forge-text/65">Sin valores</li>}
    </ul>}
  </li>;
}

export default function DebugVariables({ scopes }: { scopes: DebugScope[] }) {
  return <ul className="text-[11px] pb-1">
    {scopes.map((scope, index) => <Variable key={index} row={{ name: scope.name, ref: scope.ref, value: '' }}
      initial={scope.values.length ? scope.values : undefined} />)}
  </ul>;
}
