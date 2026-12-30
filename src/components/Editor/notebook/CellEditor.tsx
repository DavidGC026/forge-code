import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Braces, Check, ChevronRight, ChevronDown, Loader2, Play, Text, Trash2, X } from 'lucide-react';
import type { BookModel } from '../../../../electron/extensions/domain/notebook-protocol';
import type { BookCell } from '../../../../electron/extensions/domain/notebook-data';
import CellOutput from './CellOutput';

type Props = {
  model: BookModel; cell: BookCell; index: number; total: number; selected: boolean; locked: boolean; fontSize: number;
  run?(): void; running?: boolean; pending?: boolean;
  select(): void; change(value: string): void; move(by: number): void; remove(): void;
};
export const icon = 'inline-flex h-6 min-w-6 items-center justify-center rounded text-forge-text-dim hover:bg-forge-accent/10 hover:text-forge-accent focus-visible:outline focus-visible:outline-1 focus-visible:outline-forge-gold disabled:pointer-events-none disabled:opacity-30';

export default function CellEditor({ model, cell, index, total, selected, locked, fontSize, select, change, move, remove, run, running, pending }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [fold, setFold] = useState(false);
  const code = cell.kind === 2;
  const number = index + 1;
  const summary = cell.executionSummary;
  useLayoutEffect(() => {
    const field = area.current;
    if (!field) return;
    let width = -1;
    function resize() {
      if (!field) return;
      field.style.height = '0px';
      field.style.height = Math.min(640, field.scrollHeight + 1) + 'px';
    }
    resize();
    const observer = new ResizeObserver(entries => {
      if (width === entries[0].contentRect.width) return;
      width = entries[0].contentRect.width;
      resize();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [cell.value, fontSize, fold]);

  return (
    <section data-cell={cell.id} aria-label={'Celda ' + number}
      onFocus={select} onMouseDown={select}
      className={'group flex min-w-0 items-start gap-3 rounded-sm border-l-2 pr-1 ' +
        (selected ? 'border-forge-accent' : 'border-transparent')}>
      <div className="flex w-9 shrink-0 flex-col items-end gap-1 pl-1 pt-1">
        <button type="button" className={icon} onClick={() => setFold(!fold)}
          aria-expanded={!fold} aria-label={(fold ? 'Expandir' : 'Contraer') + ' celda ' + number}>
          {fold ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        {code && run && <button aria-label={'Ejecutar celda ' + number} title="Ejecutar celda (Ctrl+Enter)"
          className={icon + ' text-forge-gold'} disabled={locked} onClick={run}>
          {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
        </button>}
        {code && <span className="font-mono text-[11px] text-forge-text-dim">[{pending && !running ? '…' : summary?.executionOrder ?? ' '}]</span>}
      </div>
      <div className={'min-w-0 flex-1 overflow-hidden rounded-md border ' +
        (selected ? 'border-forge-text-dim/55' : 'border-forge-border')}>
        <div className={'flex min-h-8 items-center justify-between gap-2 pl-3 pr-1.5 text-[11px] ' +
          (code ? 'bg-forge-bg' : 'bg-forge-bg/50')}>
          <div className="flex min-w-0 items-center gap-2 truncate text-forge-text-dim">
            {code ? <Braces size={13} className="shrink-0 text-forge-gold" /> : <Text size={14} className="shrink-0" />}
            <span className="truncate font-mono">{code ? cell.languageId : 'Markdown'}</span>
            {!pending && summary?.success !== undefined && (
              <span className="flex items-center gap-1" aria-label={summary.success ? 'Ejecución correcta' : 'Error de ejecución'}>
                {summary.success ? <Check size={13} className="text-forge-success" /> : <X size={13} className="text-forge-danger" />}
                {summary.timing && (summary.timing.endTime - summary.timing.startTime) + ' ms'}
              </span>
            )}
            {fold && <span className="truncate">{cell.value.split('\n', 1)[0]}</span>}
          </div>
          <div className={'flex shrink-0 items-center gap-0.5 ' + (selected ? '' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}>
            <button className={icon} disabled={locked || index === 0} aria-label={'Subir celda ' + number}
              title="Subir celda" onClick={() => move(-1)}><ArrowUp size={14} /></button>
            <button className={icon} disabled={locked || index === total - 1} aria-label={'Bajar celda ' + number}
              title="Bajar celda" onClick={() => move(1)}><ArrowDown size={14} /></button>
            <button className={icon + ' hover:text-forge-danger'} disabled={locked} aria-label={'Eliminar celda ' + number}
              title="Eliminar celda" onClick={remove}><Trash2 size={13} /></button>
          </div>
        </div>
        {!fold && <>
          <textarea className={'block w-full resize-none overflow-auto border-none px-3 py-2.5 leading-relaxed text-forge-text outline-none caret-forge-accent selection:bg-forge-accent/30 ' +
              (code ? 'bg-forge-input font-mono' : 'bg-forge-editor')}
            value={cell.value} rows={1} ref={area} readOnly={locked} spellCheck={false}
            aria-label={'Contenido de la celda ' + number} placeholder={code ? 'Escribe código' : 'Escribe en Markdown'}
            style={{ fontSize, tabSize: 2 }} onChange={event => change(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && run && !locked) {
                event.preventDefault();
                run();
                return;
              }
              if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.metaKey || locked || !code) return;
              event.preventDefault();
              const field = event.currentTarget;
              field.setRangeText('  ', field.selectionStart, field.selectionEnd, 'end');
              change(field.value);
            }} />
          {cell.outputs?.map((output, i) => <CellOutput key={i} output={output} model={model} index={i} cell={cell.id} />)}
        </>}
      </div>
    </section>
  );
}
