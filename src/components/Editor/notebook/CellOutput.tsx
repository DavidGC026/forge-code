import { useLayoutEffect } from 'react';
import { Blocks, X } from 'lucide-react';
import { useSurfaceBounds } from '../../Extensions/useSurfaceBounds';
import { notebookAction } from '../../../extensions/notebooks';
import type { BookModel } from '../../../../electron/extensions/domain/notebook-protocol';
import type { OutputView } from '../../../../electron/extensions/domain/notebook-renderers';
import type { BookItem, BookOutput } from '../../../../electron/extensions/domain/notebook-data';

const stream = 'application/vnd.code.notebook.';
const images = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function decode(item: BookItem) {
  const bytes = Uint8Array.from(atob(item.base64), char => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function render(item: BookItem) {
  const { mime } = item;
  if (images.has(mime)) return <img className="max-h-[480px] max-w-full" src={'data:' + mime + ';base64,' + item.base64} alt="Resultado de la celda" />;
  if (mime === 'application/json' || mime === stream + 'error') {
    try {
      const data = JSON.parse(decode(item));
      return mime === 'application/json' ? JSON.stringify(data, null, 2) :
        <span className="text-forge-danger">{[data.name, data.message].filter(Boolean).join(' · ') || 'Error'}</span>;
    } catch { return decode(item); }
  }
  if (mime === stream + 'stderr') return <span className="text-forge-danger">{decode(item)}</span>;
  if (mime === stream + 'stdout' || mime.startsWith('text/')) return decode(item);
  return <span className="text-forge-text-dim">Salida en {mime}</span>;
}

function BuiltinOutput({ output }: { output: BookOutput }) {
  const streams = output.items.filter(item => [stream + 'stdout', stream + 'stderr'].includes(item.mime));
  const preferred = output.items.find(item => images.has(item.mime)) ??
    output.items.find(item => item.mime === 'text/plain') ?? output.items[0];
  const selected = streams.length ? streams : preferred ? [preferred] : [];
  if (!selected.length) return null;
  return (
    <pre className="max-h-[440px] overflow-auto whitespace-pre-wrap break-words border-t border-forge-border bg-forge-bg/70 px-3 py-2 font-mono text-[13px] leading-5 select-text">
      {selected.map((item, i) => <span key={i}>{render(item)}</span>)}
    </pre>
  );
}
function InteractiveOutput({ book, view }: { book: number; view: OutputView }) {
  const area = useSurfaceBounds('output-' + view.slot, (bounds, covered) => {
    void window.electronAPI.ext.notebooks.layout({ key: book, slot: view.slot, bounds: covered ? undefined : bounds }).catch(() => {});
  });
  useLayoutEffect(() => {
    if (!view.loading) area.current?.scrollIntoView({ block: 'nearest' });
  }, [view.loading, view.slot]);
  return (
    <div ref={area} style={{ height: view.height }} data-output-view={view.slot}
      aria-label={view.label} className="flex w-full items-center justify-center bg-forge-input text-xs text-forge-text-dim">
      {view.loading && <span role="status">Preparando salida…</span>}
    </div>
  );
}

type Props = { model: BookModel; cell: string; index: number; output: BookOutput };
export default function CellOutput({ model, cell, index, output }: Props) {
  const { key, renderers } = model;
  const view = model.view?.cell === cell && model.view.index === index ? model.view : undefined;
  const providers = renderers.filter(provider => output.items.some(item => provider.mimeTypes.includes(item.mime)));
  const button = 'flex items-center gap-1.5 rounded px-2 py-1 text-[11px] text-forge-text hover:bg-forge-wash/10 disabled:opacity-50';
  return <>
    {view ? (
      <div className="flex min-h-8 items-center gap-2 border-t border-forge-border bg-forge-bg px-3 text-xs text-forge-text-dim">
        <Blocks size={13} className="shrink-0 text-forge-accent" />
        <span className="truncate text-forge-text">{view.label}</span>
        <span className="truncate">{view.owner}</span>
        <button className={button + ' ml-auto shrink-0'} aria-label="Cerrar vista de salida"
          onClick={() => void notebookAction({ key, action: 'dismiss', slot: view.slot })}>
          <X size={13} />Cerrar vista
        </button>
      </div>
    ) : model.online && providers.length > 0 && (
      <div className="flex flex-wrap items-center gap-2 border-t border-forge-border bg-forge-bg px-2 py-1">
        {providers.map(item => (
          <button key={item.owner + '/' + item.id} className={button} disabled={!!model.run} title={item.owner}
            aria-label={'Ver con ' + item.label} onClick={() => void notebookAction({
              key, action: 'render', owner: item.owner, cell, index, renderer: item.id,
            })}>
            <Blocks size={13} className="text-forge-accent" />Ver con {item.label}
            <span className="text-forge-text-dim">{item.owner}</span>
          </button>
        ))}
      </div>
    )}
    {view?.error && <div role="status" className="px-3 py-2 text-xs text-forge-danger">{view.error}</div>}
    {view && !view.error ? <InteractiveOutput book={key} view={view} /> : <BuiltinOutput output={output} />}
  </>;
}
