import { useEffect, useRef, useState } from 'react';
import { BarChart3, Loader2, X } from 'lucide-react';
import type { CoverageCount, CoverageFile } from '../../../electron/extensions/domain/test-coverage';
import { hideCoverage, useCoverage } from '../../extensions/coverageMarks';
import { useStore } from '../../store';

function percent(count: CoverageCount) {
  if (!count.total) return;
  return count.covered === count.total ? 100 : Math.min(99, Math.round(count.covered * 100 / count.total));
}
function label(count: CoverageCount) {
  const value = percent(count);
  return value === undefined ? '—' : value + ' %';
}
function stat(name: string, count?: CoverageCount) {
  return count ? name + ' ' + count.covered + '/' + count.total : undefined;
}

export default function TestCoverage({ controller, files }: { controller: number; files: CoverageFile[] }) {
  const [loading, setLoading] = useState<number>();
  const [error, setError] = useState('');
  const generation = useRef(0);
  const latest = useRef(files);
  latest.current = files;
  const selected = useCoverage(s => s.shown?.controller === controller ? s.shown : undefined);
  useEffect(() => () => { generation.current++; hideCoverage(controller); }, [controller]);
  useEffect(() => {
    if (selected && !files.some(file => file.key === selected.file)) hideCoverage(controller);
  }, [controller, files, selected]);

  const open = async (file: CoverageFile) => {
    const revision = ++generation.current;
    const current = () => generation.current === revision && latest.current.some(item => item.key === file.key);
    setLoading(file.key);
    setError('');
    try {
      const result = await window.electronAPI.ext.tests.request({ controller, action: 'coverage', file: file.key });
      if (!current()) return;
      if (typeof result !== 'object' || !result.coverage) throw new Error();
      const opened = await useStore.getState().openFilePath(result.path, {
        line: result.startLine + 1, column: result.startCharacter + 1,
        endLine: result.endLine + 1, endColumn: result.endCharacter + 1,
      });
      if (!current()) return;
      if (!opened.success) throw new Error();
      useCoverage.setState({ shown: { controller, file: file.key, path: opened.filePath, ...result.coverage } });
    } catch { if (current()) setError('No se pudo abrir la cobertura de este archivo.'); }
    finally { if (revision === generation.current) setLoading(undefined); }
  };
  const total = files.reduce((sum, { statements }) =>
    ({ covered: sum.covered + statements.covered, total: sum.total + statements.total }), { covered: 0, total: 0 });
  return <section aria-label="Cobertura" className="rounded bg-forge-input/60 py-1 mt-2 text-[11px]">
    <div className="flex gap-1.5 items-center px-2 py-1">
      <BarChart3 size={13} className="text-forge-gold"/>
      <h4 className="flex-1 font-medium text-forge-text-strong">Cobertura</h4>
      <span className="text-forge-text/80 tabular-nums" title={stat('Instrucciones', total)}>
        {files.length === 1 ? '1 archivo' : label(total)}
      </span>
      {selected && <button className="rounded p-1 hover:bg-forge-wash/10" aria-label="Quitar marcas de cobertura"
        title="Quitar marcas de cobertura" onClick={() => hideCoverage(controller)}><X size={12}/></button>}
    </div>
    <ul className="max-h-48 overflow-auto sidebar-scroll">
      {files.map(item => {
        const progress = percent(item.statements);
        const color = progress === 100 ? 'bg-forge-success' : progress ? 'bg-forge-gold' : 'bg-forge-danger';
        const active = selected?.file === item.key;
        return <li key={item.key}>
          <button onClick={() => void open(item)} aria-label={'Ver cobertura de ' + item.label} aria-current={active || undefined}
            className={'text-left block px-2 py-1.5 w-full hover:bg-forge-wash/5 ' + (active ? 'bg-forge-wash/5' : '')}>
            <span className="flex gap-1.5 items-center text-forge-text-strong">
              {loading === item.key && <Loader2 size={12} className="animate-spin"/>}
              <span className="flex-1 truncate">{item.label}</span>
              <span className="tabular-nums">{label(item.statements)}</span>
            </span>
            <span className="block h-1 my-1 bg-forge-border rounded overflow-hidden">
              <span className={'block h-full ' + color} style={{ width: (progress ?? 0) + '%' }}/>
            </span>
            <span className="flex flex-wrap gap-x-2 text-forge-text/80 text-[10px]">
              {[stat('Instrucciones', item.statements), stat('Ramas', item.branches),
                stat('Declaraciones', item.declarations)].filter(Boolean).map(value =>
                  <span key={value} className="whitespace-nowrap">{value}</span>)}
            </span>
          </button>
        </li>;
      })}
    </ul>
    {selected && <p className="px-2 py-1 text-forge-text/80">
      {!selected.points.length ? 'El perfil solo ofrece totales.' : <>
        <span className="text-forge-success">Cubierta</span> · <span className="text-forge-gold">Parcial</span> · <span className="text-forge-danger">Sin cubrir</span>
        {selected.truncated && <span className="block">Se muestran los primeros resultados.</span>}
      </>}
    </p>}
    {error && <p role="alert" className="text-forge-gold px-2 py-1">{error}</p>}
  </section>;
}
