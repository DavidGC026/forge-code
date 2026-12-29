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
        <span className="text-[#ff9fa7]">{[data.name, data.message].filter(Boolean).join(' · ') || 'Error'}</span>;
    } catch { return decode(item); }
  }
  if (mime === stream + 'stderr') return <span className="text-[#ff9fa7]">{decode(item)}</span>;
  if (mime === stream + 'stdout' || mime.startsWith('text/')) return decode(item);
  return <span className="text-forge-text-dim">Salida en {mime}</span>;
}

export default function CellOutput({ output }: { output: BookOutput }) {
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
