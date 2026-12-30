import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Eraser } from 'lucide-react';
import { debugControl, debugRequest, useDebug } from '../../extensions/debug';

export default function DebugConsole() {
  const sessions = useDebug(state => state.view.sessions);
  // Preserve history and drafts when switching sessions. Unmount them on close.
  return sessions.length ? <>{sessions.map(item =>
    <SessionConsole key={item.key} id={item.key} />)}</> : <SessionConsole />;
}

function SessionConsole({ id }: { id?: number }) {
  const { session, output } = useDebug(state => state.view);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLPreElement>(null);
  const selected = session?.key === id;
  const paused = session?.phase === 'paused';
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [selected, output]);
  if (!selected) return null;

  const submit = async () => {
    const expression = input.trim();
    if (!expression || !paused || busy) return;
    setBusy(true);
    setInput('');
    const next = [...history, expression].slice(-100);
    setHistory(next);
    setIndex(next.length);
    try {
      setError(await debugControl({ action: 'evaluate', expression }) ? '' : 'No se pudo evaluar la expresión.');
    } finally { setBusy(false); }
  };

  return <div className="absolute inset-0 flex flex-col text-forge-text font-mono text-[13px]">
    <pre ref={log} aria-label="Salida del depurador"
      className="flex-1 min-h-0 overflow-auto sidebar-scroll whitespace-pre-wrap break-all px-3 py-2 pr-9">
      {output || (session ? 'Esperando salida…' : 'Inicia una configuración desde Ejecutar para ver la salida.')}
    </pre>
    <button title="Limpiar consola" aria-label="Limpiar consola" className="absolute right-3 top-1 p-1 hover:text-forge-accent"
      onClick={() => void debugRequest({ action: 'clear', session: id })}><Eraser size={14} /></button>
    {error && <div role="alert" className="text-forge-gold text-xs px-3">{error}</div>}
    {session && <div className="flex items-center px-2 py-1.5 gap-1 border-t border-forge-border">
      <ChevronRight size={14} className="text-forge-accent" />
      <input aria-label="Evaluar expresión" className="min-w-0 flex-1 bg-transparent outline-none"
        disabled={!paused} readOnly={busy} value={input} maxLength={4096} spellCheck={false}
        placeholder={paused ? 'Escribe una expresión y pulsa Enter' : 'Pausa la ejecución para evaluar una expresión'}
        onChange={event => setInput(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter') void submit();
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const target = Math.max(0, Math.min(history.length, index + (event.key === 'ArrowUp' ? -1 : 1)));
            setIndex(target);
            setInput(history[target] || '');
          }
        }} />
    </div>}
  </div>;
}
