import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Braces, ChevronRight, FileCode2, ListTree, Loader2, Network, Search } from 'lucide-react';
import type { ProjectKind, Relation } from '../../electron/extensions/domain/project-symbols';
import { documentSyncService } from '../extensions/registry';
import { expandSymbol, findSymbols, resolveSymbol, type SymbolRow } from '../extensions/language/projectNavigation';
import { useStore } from '../store';

const labels = { workspaceSymbols: 'Buscar símbolo en el proyecto', callHierarchy: 'Jerarquía de llamadas',
  typeHierarchy: 'Jerarquía de tipos' };
const directions: Record<Relation, string> = {
  incoming: 'Entrantes', outgoing: 'Salientes', supertypes: 'Supertipos', subtypes: 'Subtipos',
};

export default function ProjectNavigator({ mode }: { mode: ProjectKind }) {
  const workspace = useStore(s => s.workspacePath);
  const tab = useStore(s => s.openTabs.find(t => t.id === s.activeTabId));
  const cursor = useStore(s => s.cursorPosition);
  const setOpen = useStore(s => s.setQuickOpenOpen);
  const close = () => setOpen(false);
  const search = mode === 'workspaceSymbols';
  const choices: Relation[] = mode === 'typeHierarchy' ? ['supertypes', 'subtypes'] : ['incoming', 'outgoing'];
  const [direction, setDirection] = useState(choices[0]);
  const [query, setQuery] = useState('');
  const [trail, setTrail] = useState<SymbolRow[]>([]);
  const [rows, setRows] = useState<SymbolRow[]>([]);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const opening = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const expanded = trail[trail.length - 1];
  const needle = search ? query.trim() : '';
  const current = useRef<HTMLDivElement>(null);
  const visible = search ? rows : rows.filter(({ item }) =>
    (item.name + ' ' + item.detail).toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    field.current?.focus();
    const api = window.electronAPI.ext.providers;
    let active = true;
    let keys = '';
    const sub = api.onChange(snapshot => {
      const next = snapshot.providers.filter(p => p.kind === mode).map(p => p.key).join(',');
      if (keys !== next) { keys = next; refresh(n => n + 1); }
    });
    if (search) void api.activateSymbols().then(() => { if (active) refresh(n => n + 1); }).catch(() => undefined);
    return () => { active = false; sub.dispose(); opening.current?.abort(); };
  }, [mode, search]);

  useEffect(() => () => opening.current?.abort(), [needle, direction, expanded, workspace, revision]);

  useEffect(() => {
    setTrail([]);
  }, [tab?.id, tab?.content, workspace, revision]);

  useEffect(() => {
    const api = window.electronAPI;
    const task = new AbortController();
    const signal = task.signal;
    setError('');
    setBusy(true);
    setRows([]);
    setSelected(0);
    const run = async () => {
      if (expanded) {
        const children = await expandSymbol(api.ext.providers, expanded, direction, signal);
        if (!signal.aborted) setRows(children);
        return;
      }
      const uri = !search && tab ? tab.path : '';
      if (uri) documentSyncService.flush(uri);
      const version = search ? 0 : tab && documentSyncService.revisionFor(uri, tab.content);
      if (version === undefined) { setError('Abre un archivo y coloca el cursor sobre un símbolo.'); return; }
      const input = search ? { search: needle } : { position: { line: cursor.line - 1, character: cursor.column - 1 } };
      await findSymbols(api, mode, { uri, version }, input, signal, result => {
        if (!search && result.length === 1) setTrail([result[0]]);
        else setRows(result);
      });
    };
    const timer = window.setTimeout(() => {
      void run().catch(() => { if (!signal.aborted) setError('No se pudo consultar el proyecto.'); })
        .finally(() => { if (!signal.aborted) setBusy(false); });
    }, search ? 140 : 0);
    return () => { window.clearTimeout(timer); task.abort(); };
  }, [mode, search, needle, expanded, direction, revision, workspace, tab?.path, tab?.content, cursor.line, cursor.column]);

  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest' }); }, [selected, rows]);

  const open = async (row: SymbolRow) => {
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    try {
      const target = await resolveSymbol(window.electronAPI, row, controller.signal);
      if (target && !controller.signal.aborted) {
        // Opening a document changes the active tab and invalidates the graph.
        // The resolved navigation must be allowed to finish through that change.
        opening.current = null;
        if ((await useStore.getState().openFilePath(target.path, target.options)).success) {
          if (useStore.getState().quickOpenMode === mode) close();
          return;
        }
      }
    } catch { /* The project or the provider may have changed. */ }
    if (!controller.signal.aborted) setError('El destino ya no está disponible. Repite la búsqueda.');
  };

  const move = (row?: SymbolRow) => {
    if (search || (row && !row.item.handle)) return;
    setTrail(items => row ? [...items.slice(-31), row] : items.slice(0, -1));
    setQuery('');
    field.current?.focus();
  };
  const keydown = (event: React.KeyboardEvent) => {
    const row = visible[selected];
    switch (event.key) {
      case 'Escape': close(); break;
      case 'ArrowDown': setSelected(i => Math.min(i + 1, Math.max(0, visible.length - 1))); break;
      case 'ArrowUp': setSelected(i => Math.max(0, i - 1)); break;
      case 'Enter': if (row && event.target === field.current) void open(row); else return; break;
      case 'ArrowRight': if (!search && row && !query) move(row); else return; break;
      case 'ArrowLeft': if (trail.length > 1 && !query) move(); else return; break;
      case 'Backspace': if (search && !query) setOpen(true); else return; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const Icon = search ? Search : mode === 'callHierarchy' ? Network : ListTree;
  return (
    <div className="command-palette-overlay fixed inset-0 z-50 flex justify-center items-start pt-[72px]"
      onMouseDown={close} onKeyDown={keydown}>
      <div className="w-[min(660px,94vw)] max-h-[70vh] bg-forge-sidebar border border-forge-border rounded-md shadow-2xl overflow-hidden flex flex-col"
        role="dialog" aria-label={labels[mode]} onMouseDown={e => e.stopPropagation()}>
        <div className="px-3 pt-3 pb-2 flex items-center gap-2 text-xs text-forge-text">
          <Icon size={15} className="text-forge-accent" />
          <strong className="mr-auto">{labels[mode]}</strong>
          {busy && <Loader2 size={14} className="animate-spin" />}
          {!search && choices.map(value => <button key={value} aria-pressed={direction === value}
            className={`px-2 py-1 rounded ${value === direction ? 'text-forge-accent bg-forge-accent/15' : 'text-forge-text/65 hover:bg-white/5'}`}
            onClick={() => { setDirection(value); field.current?.focus(); }}>{directions[value]}</button>)}
        </div>
        {!!expanded && <div className="px-3 pb-2 flex gap-1 text-xs items-center text-forge-text/75">
          {trail.length > 1 && <button title="Volver" aria-label="Volver" onClick={() => move()}><ArrowLeft size={16} /></button>}
          {trail.slice(-4).map((row, i) => <button className="flex gap-1 items-center truncate hover:text-forge-accent"
            onClick={() => void open(row)} key={i}><ChevronRight size={12} />{row.item.name}</button>)}
        </div>}
        <div className="px-3 pb-2 border-b border-forge-border/50">
          <input ref={field} className="w-full bg-forge-input text-forge-text text-sm px-3 py-1.5 rounded outline-none border border-forge-accent/50 focus:border-forge-accent"
            role="combobox" aria-controls="project-results" aria-expanded aria-label={labels[mode]} aria-autocomplete="list"
            aria-activedescendant={visible[selected] ? 'symbol-' + selected : undefined}
            placeholder={search ? 'Nombre de clase, función o variable…' : 'Filtrar resultados…'}
            maxLength={512} value={query} onChange={event => { setQuery(event.target.value); setSelected(0); }} />
        </div>
        {error && <div role="alert" className="px-4 py-2 text-xs text-forge-text">{error}</div>}
        <div className="overflow-y-auto sidebar-scroll" id="project-results" role="listbox" aria-busy={busy}>
          {!error && !visible.length && <div className="px-4 py-7 text-center text-forge-text/60 text-sm" role="status">
            {busy ? 'Buscando…' : search ? 'Sin símbolos coincidentes en el proyecto.' :
              expanded ? 'Sin relaciones en esta dirección.' : 'Sin jerarquía disponible en la posición actual.'}
          </div>}
          {visible.map((row, i) => {
            const { item, source } = row;
            const path = workspace && item.uri.startsWith(workspace) ? item.uri.slice(workspace.length + 1) : item.uri;
            const line = (item.selection ?? item.range).startLine + 1;
            const Kind = [4, 5, 10, 11].includes(item.kind) ? Braces : FileCode2;
            return <div role="option" aria-selected={selected === i} id={'symbol-' + i} key={i}
              ref={i === selected ? current : undefined} onMouseMove={() => setSelected(i)}
              className={`flex items-center px-3 text-[13px] gap-2 ${i === selected ? 'bg-forge-accent/15 text-forge-accent' : 'text-forge-text'}`}>
              <button tabIndex={-1} className="min-w-0 flex flex-1 gap-2 items-center py-2" title={source.owner + ' · ' + item.uri}
                onClick={() => void open(row)}>
                <Kind size={14} className="shrink-0" />
                <span className={`truncate ${item.deprecated ? 'line-through' : ''}`}>{item.name}</span>
                {item.detail && <span className="text-xs text-forge-text/55 truncate">{item.detail}</span>}
                {!!item.fromRanges?.length && <span className="text-xs opacity-70">×{item.fromRanges.length}</span>}
                <span dir="rtl" className="ml-auto text-[11px] text-forge-text/60 truncate max-w-[48%]"><bdi>{path}:{line}</bdi></span>
              </button>
              {!search && <button className="shrink-0 p-1 hover:bg-white/10" onClick={() => move(row)}
                title={'Explorar ' + item.name} aria-label={'Explorar ' + item.name}><ArrowRight size={15} /></button>}
            </div>;
          })}
        </div>
        <div className="border-t border-forge-border/50 text-[11px] text-forge-text/60 flex gap-4 px-3 py-2">
          <span>↑ ↓ Mover</span><span>Enter Abrir</span>{!search && <span>← → Explorar</span>}
          <span className="ml-auto">Esc Cerrar</span>
        </div>
      </div>
    </div>
  );
}
