import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useStore } from '../../store';
import { monacoProviders } from '../../extensions/language';
import { streamSymbols, type VisibleSymbol } from '../../extensions/language/outline';
import { lspClient } from '../../lsp/client';

function symbolKindLabel(kind: number): string {
  const labels: Record<number, string> = {
    2: 'mod', 3: 'ns', 4: 'pkg', 5: 'class', 6: 'mét', 7: 'prop', 8: 'campo',
    9: 'ctor', 10: 'enum', 11: 'intf', 12: 'func', 13: 'var', 14: 'const', 23: 'tipo',
  };
  return labels[kind] ?? 'sym';
}

export function OutlineSection() {
  const openTabs = useStore((s) => s.openTabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const openFilePath = useStore((s) => s.openFilePath);

  const tab = openTabs.find((t) => t.id === activeTabId);
  const filePath = tab && !tab.imageDataUrl && !tab.gitDiff && !tab.extension && !tab.notebook && !tab.webview ? tab.path : null;

  const [symbols, setSymbols] = useState<VisibleSymbol[]>([]);
  const revision = React.useSyncExternalStore(monacoProviders.subscribeOutline, monacoProviders.outlineRevision);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setSymbols([]);
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setSymbols([]);
    setBusy(true);
    const timer = window.setTimeout(() => {
      void streamSymbols(
        controller.signal, lspClient.fetchDocumentSymbols(filePath),
        monacoProviders.symbols(filePath, tab?.content ?? '', controller.signal), setSymbols,
      ).finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [filePath, tab?.content, revision]);

  const jumpTo = (sym: VisibleSymbol) => {
    if (!filePath) return;
    void openFilePath(filePath, {
      line: sym.startLine, column: sym.startColumn, endLine: sym.selectionEndLine, endColumn: sym.selectionEndColumn,
    });
  };

  return (
    <>
      {!filePath ? (
        <p className="italic">No hay un archivo activo.</p>
      ) : busy && !symbols.length ? (
        <p className="italic flex items-center gap-1.5">
          <Loader2 size={12} className="animate-spin" /> Cargando símbolos…
        </p>
      ) : symbols.length === 0 ? (
        <p className="italic">No se encontraron símbolos en el archivo activo.</p>
      ) : (
        <div className="space-y-0.5">
          {symbols.map((sym, i) => (
            <button
              key={`${sym.name}-${sym.startLine}-${i}`}
              onClick={() => jumpTo(sym)}
              className="w-full flex items-center gap-1.5 text-left hover:text-forge-accent transition-colors truncate"
              style={{ paddingLeft: `${sym.depth * 10}px` }}
              title={`${sym.name} · línea ${sym.startLine}`}
            >
              <span className="text-[9px] uppercase text-forge-text-dim/75 flex-shrink-0 w-8">
                {symbolKindLabel(sym.kind)}
              </span>
              <span className="truncate">{sym.name}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
