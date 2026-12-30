import type * as Monaco from 'monaco-editor';
import { create } from 'zustand';
import type { CoverageReport } from '../../electron/extensions/domain/test-coverage';
import './coverageMarks.css';

type Display = CoverageReport & { controller: number; file: number; path: string };
export const useCoverage = create<{ shown?: Display }>(() => ({}));

export function hideCoverage(controller: number) {
  if (useCoverage.getState().shown?.controller === controller) useCoverage.setState({ shown: undefined });
}

export function attachCoverageMarks(editor: Monaco.editor.IStandaloneCodeEditor, monaco: typeof Monaco) {
  const marks = editor.createDecorationsCollection();
  const current = () => {
    const { shown } = useCoverage.getState();
    if (shown && editor.getModel()?.uri.toString() === monaco.Uri.file(shown.path).toString()) return shown;
  };
  const draw = () => {
    const display = current();
    const model = editor.getModel();
    if (!model || !display) { marks.clear(); return; }
    const lines = new Map<number, { total: number; covered: number }>();
    for (const point of display.points) {
      const line = point.startLine + 1;
      if (line > model.getLineCount()) continue;
      const status = lines.get(line) ?? { total: 0, covered: 0 };
      status.total++;
      if (point.hits) status.covered++;
      lines.set(line, status);
    }
    const rows: Monaco.editor.IModelDeltaDecoration[] = [];
    for (const [line, { total, covered }] of lines) {
      const state = covered === total ? 'hit' : covered === 0 ? 'miss' : 'partial';
      const label = state === 'hit' ? 'Cubierta' : state === 'miss' ? 'Sin cubrir' : 'Cobertura parcial';
      rows.push({
        range: new monaco.Range(line, 1, line, model.getLineMaxColumn(line)),
        options: {
          isWholeLine: true, className: 'forge-coverage-' + state,
          linesDecorationsClassName: 'forge-coverage-mark-' + state,
          hoverMessage: { value: label + ' · ' + covered + ' de ' + total + ' ubicaciones' },
          overviewRuler: state === 'hit' ? undefined : {
            color: state === 'miss' ? '#FF667B' : '#FFD881', position: monaco.editor.OverviewRulerLane.Center,
          },
        },
      });
    }
    marks.set(rows);
  };
  const subscription = useCoverage.subscribe(draw);
  const model = editor.onDidChangeModel(draw);
  const content = editor.onDidChangeModelContent(() => {
    const display = current();
    if (display) hideCoverage(display.controller);
  });
  editor.onDidDispose(() => { subscription(); model.dispose(); content.dispose(); });
  draw();
}
