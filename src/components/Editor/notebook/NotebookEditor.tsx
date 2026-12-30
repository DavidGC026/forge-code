import { useEffect, useMemo, useRef, useState } from 'react';
import { Braces, NotebookText, Play, Plus, Save, Square, Text, Undo2 } from 'lucide-react';
import type { Tab } from '../../../types';
import { useStore } from '../../../store';
import { notebookAction, refreshNotebooks } from '../../../extensions/notebooks';
import { encodeBook, parseBook, type BookCell } from '../../../../electron/extensions/domain/notebook-data';
import { supportsCode } from '../../../../electron/extensions/domain/notebook-execution';
import type { BookModel } from '../../../../electron/extensions/domain/notebook-protocol';
import CellEditor, { icon } from './CellEditor';

const tool = icon + ' h-7 gap-1.5 px-2 text-xs text-forge-text';
type Props = { tab: Tab; model: BookModel };

export default function NotebookEditor({ tab, model }: Props) {
  const fontSize = useStore(state => state.editorFontSize);
  const update = useStore(state => state.updateTabContent);
  const save = useStore(state => state.saveFile);
  const data = useMemo(() => parseBook(tab.content), [tab.content]);
  const { cells } = data;
  const [selected, setSelected] = useState(model.selected);
  const [removed, setRemoved] = useState<{ cell: BookCell; index: number }>();
  const scroll = useRef<HTMLDivElement>(null);
  const selection = useRef(selected);
  const [launching, setLaunching] = useState(false);
  const locked = !model.online || launching || !!model.run;
  const { controllers, key } = model;
  const kernel = controllers.find(item => item.token === model.controller) ??
    (controllers.length === 1 || controllers[0]?.preferred ? controllers[0] : undefined);
  const supported = (cell: BookCell) => !!kernel && supportsCode(kernel, cell);
  const runnable = cells.filter(supported).length;

  async function run(index?: number) {
    if (locked || !kernel || !runnable) return;
    setLaunching(true);
    const result = await notebookAction({ key, action: 'run', kernel: kernel.token, index, content: tab.content });
    // Apply the acknowledged revision before allowing edits again.
    if (result) await refreshNotebooks();
    setLaunching(false);
  }

  function focus(index: number, edit = false) {
    selection.current = index;
    setSelected(index);
    requestAnimationFrame(() => {
      const section = scroll.current?.querySelectorAll<HTMLElement>('[data-cell]')[index];
      if (!section) return;
      if (edit) section.querySelector('textarea')?.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'nearest' });
    });
  }

  useEffect(() => {
    if (model.selected !== selection.current) focus(model.selected);
  }, [model.selected]);
  useEffect(() => { if (!tab.isUnsaved) setRemoved(undefined); }, [tab.savedContent]);

  function select(index: number) {
    if (index === selection.current || locked) return;
    setSelected(index);
    selection.current = index;
    void notebookAction({ action: 'select', key, index });
  }

  function commit(next: BookCell[], index?: number, edit = false) {
    if (locked) return;
    try {
      const content = encodeBook({ ...data, cells: next });
      update(tab.id, content);
      if (index === undefined) return;
      focus(index, edit);
      void notebookAction({ action: 'edit', key, content });
      void notebookAction({ action: 'select', key, index });
    } catch {
      useStore.setState({ saveError: 'El cambio excede el límite del cuaderno.' });
    }
  }

  function insert(kind: 1 | 2) {
    const index = Math.min(cells.length, selected + 1);
    const code = cells[selected]?.kind === 2 ? cells[selected] : cells.find(cell => cell.kind === 2);
    const cell = { id: crypto.randomUUID(), value: '', kind, languageId: kind === 1 ? 'markdown' : code?.languageId ?? 'plaintext' };
    commit([...cells.slice(0, index), cell, ...cells.slice(index)], index, true);
  }

  function restore() {
    if (!removed || cells.some(cell => cell.id === removed.cell.id)) return;
    const index = Math.min(removed.index, cells.length);
    commit([...cells.slice(0, index), removed.cell, ...cells.slice(index)], index);
    setRemoved(undefined);
  }

  return (
    <div role="region" aria-label="Editor de cuadernos" className="flex h-full min-h-0 flex-1 flex-col bg-forge-editor text-forge-text">
      <header className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-forge-border px-3 py-1.5">
        <div className="mr-auto flex min-w-0 items-center gap-2 pr-3 text-xs" title={model.owner}>
          <NotebookText size={15} className="shrink-0 text-forge-gold" />
          <span className="max-w-[180px] truncate font-medium">{model.label}</span>
          <span className="whitespace-nowrap text-forge-text-dim">{cells.length} {cells.length === 1 ? 'celda' : 'celdas'}</span>
        </div>
        <button className={tool} disabled={locked} aria-label="Agregar celda de código" onClick={() => insert(2)}>
          <Plus size={12} /><Braces size={14} className="text-forge-gold" />Código
        </button>
        <button className={tool} disabled={locked} aria-label="Agregar celda de texto" onClick={() => insert(1)}>
          <Plus size={12} /><Text size={14} />Texto
        </button>
        {removed && <button className={tool} disabled={locked} title="Recuperar la última celda eliminada"
          aria-label="Recuperar celda" onClick={restore}><Undo2 size={14} /></button>}
        <span className="mx-1 h-4 w-px bg-forge-border" />
        <button className={tool} disabled={locked} title="Guardar cuaderno (Ctrl+S)" aria-label="Guardar cuaderno"
          onClick={() => void save(tab.id)}>
          <Save size={14} className={tab.isUnsaved ? 'text-forge-accent' : ''} />
          {tab.isUnsaved ? 'Guardar' : 'Guardado'}
        </button>
      </header>
      {model.online && controllers.length > 0 && (
        <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-forge-border bg-forge-bg px-3 py-1">
          <select aria-label="Controlador de cuaderno" className="max-w-[250px] truncate rounded border border-forge-border bg-forge-input px-2 py-1 text-xs outline-none focus:border-forge-gold"
            disabled={locked} value={kernel?.token ?? ''} title={kernel?.description ?? kernel?.owner}
            onChange={event => void notebookAction({ action: 'controller', key, kernel: event.target.value })}>
            {!kernel && <option disabled value="">Elegir controlador</option>}
            {controllers.map(item => <option key={item.token} value={item.token}>{item.label} · {item.owner}</option>)}
          </select>
          {model.run ? (
            <button className={tool} onClick={() => void notebookAction({ action: 'interrupt', key })}>
              <Square className="text-forge-danger" fill="currentColor" size={12} />Detener ejecución
            </button>
          ) : (
            <button className={tool} disabled={locked || !runnable} aria-label="Ejecutar celdas compatibles"
              title={'Ejecutar con ' + (kernel?.owner ?? 'el controlador seleccionado')} onClick={() => void run()}>
              <Play className="text-forge-gold" size={13} />
              {runnable === cells.filter(cell => cell.kind === 2).length ? 'Ejecutar todo' : 'Ejecutar compatibles (' + runnable + ')'}
            </button>
          )}
          {model.run && <span role="status" className="text-xs text-forge-text-dim">
            {model.run.running.length ? 'En ejecución' : 'Preparando celdas…'}
          </span>}
        </div>
      )}
      {model.notice && <div role="status" className="bg-forge-danger/10 px-4 py-2 text-xs text-forge-danger">{model.notice}</div>}
      {!model.online && <div role="status"  className="bg-forge-gold/10 px-4 py-2 text-xs text-forge-gold">
        El serializador está desconectado. Se conservan tus cambios mientras la pestaña siga abierta.
      </div>}
      <div ref={scroll} data-view-scroll className="min-h-0 flex-1 overflow-y-auto px-3 py-5">
        <div className="mx-auto flex max-w-[980px] flex-col gap-4 pb-32">
          {!cells.length && <p className="py-10 text-center text-sm text-forge-text-dim">
            Agrega una celda de código o texto para empezar.
          </p>}
          {cells.map((cell, index) => (
            <CellEditor model={model} key={cell.id} cell={cell} index={index} total={cells.length} selected={index === selected}
              run={supported(cell) ? () => void run(index) : undefined}
              running={model.run?.running.includes(index)} pending={model.run?.cells.includes(index)}
              locked={locked} fontSize={fontSize} select={() => select(index)}
              change={value => commit(cells.map(entry => entry === cell ? { ...cell, value } : entry))}
              remove={() => {
                setRemoved({ cell, index });
                commit(cells.filter(entry => entry !== cell), Math.max(0, Math.min(cells.length - 2, index)));
              }}
              move={by => {
                const next = [...cells];
                next.splice(index, 1);
                next.splice(index + by, 0, cell);
                commit(next, index + by);
              }} />
          ))}
        </div>
      </div>
    </div>
  );
}
