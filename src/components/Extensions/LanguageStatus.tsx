import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Braces, AlertCircle, Loader2, X } from 'lucide-react';
import { submit, useExtensionUi } from '../../extensions/uiStore';
import { Label } from './ExtensionStatus';
import type { UiStatus } from '../../../electron/extensions/domain/workbench-ui';

function LanguageEntry({ item, close }: { item: UiStatus; close(): void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const content = <>
    <span className="min-w-0 flex-1">
      <span className="block text-xs text-forge-text"><Label text={item.label} /></span>
      {item.tooltip && <span className="block mt-0.5 whitespace-pre-wrap break-words text-[11px]">{item.tooltip}</span>}
      <span className="block mt-0.5 truncate font-mono text-[10px] text-forge-text-dim">{item.owner}</span>
      {error && <span role="alert" className="block text-red-300">{error}</span>}
    </span>
    {pending ? <Loader2 size={13} className="animate-spin" /> : item.actionable && <ArrowRight size={13} />}
  </>;
  const style = 'flex items-center gap-2 w-full rounded px-2 py-1.5 text-left';
  if (!item.actionable) return <div className={style}>{content}</div>;
  return <button className={style + ' hover:bg-white/[.06] focus-visible:outline-forge-accent'}
    disabled={pending} aria-label={item.accessibility || item.title || item.label}
    onClick={async () => {
      setPending(true);
      const reply = await submit({ key: item.key, action: 'run', stamp: item.stamp });
      setPending(false);
      if (reply.ok) close();
      else setError(reply.message || 'No se pudo ejecutar el comando.');
    }}>{content}</button>;
}

export default function LanguageStatus({ name }: { name: string }) {
  const items = useExtensionUi(state => state.status).filter(item => item.language && item.label)
    .sort((a, b) => b.language!.severity - a.language!.severity);
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  function close() { setOpen(false); trigger.current?.focus(); }
  const visible = open && items.length > 0;
  useEffect(() => {
    if (!visible) { setOpen(false); return; }
    const outside = (e: Event) => { if (!wrapper.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    };
    panel.current?.focus();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key);
    };
  }, [visible]);

  const label = <span className="hidden sm:inline truncate max-w-[110px]">{name}</span>;
  if (!items.length) return <span className="hidden sm:inline px-2 truncate max-w-[110px]">{name}</span>;
  const severity = items[0].language!.severity;
  const busy = items.some(item => item.language?.busy);
  const Icon = busy ? Loader2 : severity === 2 ? AlertCircle : severity === 1 ? AlertTriangle : Braces;
  const title = 'Estado del lenguaje · ' + name;
  return <div ref={wrapper} className="h-full shrink-0">
    <button type="button" ref={trigger} aria-expanded={visible} aria-label={title} title={title} aria-haspopup="dialog"
      onClick={() => setOpen(!open)}
      className="h-full flex items-center gap-1 px-2 hover:bg-white/[.06] hover:text-forge-text aria-expanded:bg-white/[.09]">
      <Icon size={12} className={(busy ? 'animate-spin ' : '') + (severity === 2 ? 'text-red-300' : severity ? 'text-forge-gold' : '')} />
      {label}
    </button>
    {visible && <div role="dialog" aria-label={title} ref={panel} tabIndex={-1}
      className="fixed right-2 bottom-7 z-[110] w-[min(300px,calc(100vw-16px))] max-h-[60vh] overflow-y-auto sidebar-scroll rounded-md border border-forge-border bg-forge-sidebar shadow-xl p-1 text-[11px] outline-none">
      <div className="flex items-center justify-between gap-2 font-medium text-forge-text px-2 py-1 border-b border-forge-border mb-1">
        <span className="truncate">{title}</span>
        <button type="button" aria-label="Cerrar estado del lenguaje" className="p-1 hover:bg-white/10 rounded" onClick={close}><X size={13}/></button>
      </div>
      {items.map(item => <LanguageEntry key={item.key} item={item} close={() => setOpen(false)}/>)}
    </div>}
  </div>;
}
