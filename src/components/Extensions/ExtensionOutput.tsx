import { useLayoutEffect, useRef } from 'react';
import { Eraser, ScrollText } from 'lucide-react';
import { submit, useExtensionUi } from '../../extensions/uiStore';

export default function ExtensionOutput() {
  const { selected, channels, select } = useExtensionUi();
  const channel = channels.find(c => c.key === selected);
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => { follow.current = true; }, [selected]);
  useLayoutEffect(() => {
    const box = output.current;
    if (box && follow.current) box.scrollTop = box.scrollHeight;
  }, [channel?.text, selected]);

  if (!channel) return (
    <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-forge-text-dim">
      <ScrollText size={15} aria-hidden /> Sin canales de salida activos
    </div>
  );
  return (
    <section aria-label="Salida de extensiones" className="absolute inset-0 flex flex-col">
      <div className="flex gap-2 items-center border-b border-forge-border px-3 py-1">
        <select
          aria-label="Canal de salida"
          className="max-w-[55%] min-w-0 rounded border border-forge-border text-xs bg-forge-input px-1.5 py-1"
          value={channel.key}
          onChange={event => select(Number(event.target.value))}
        >
          {channels.map(item => <option key={item.key} value={item.key}>{item.name} · {item.owner}</option>)}
        </select>
        {channel.clipped && <span className="truncate text-[11px] text-forge-gold">Solo se muestra el final</span>}
        <button className="forge-toolbar-button ml-auto" title="Limpiar salida" aria-label="Limpiar salida"
          onClick={() => void submit({ action: 'clear', key: channel.key })}>
          <Eraser size={14} />
        </button>
      </div>
      <pre
        id="extension-output"
        ref={output}
        tabIndex={0}
        onScroll={e => {
          const box = e.currentTarget;
          follow.current = box.scrollHeight - box.clientHeight - box.scrollTop < 20;
        }}
        className="min-h-0 flex-1 overflow-auto select-text whitespace-pre-wrap break-all px-3 py-2 font-mono text-[13px] leading-5"
      >{channel.text}</pre>
    </section>
  );
}
