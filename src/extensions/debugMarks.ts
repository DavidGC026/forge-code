import type * as Monaco from 'monaco-editor';
import { toggleBreakpoint, useDebug } from './debug';
import './debugMarks.css';

export function attachDebugMarks(editor: Monaco.editor.IStandaloneCodeEditor, monaco: typeof Monaco) {
  const marks = editor.createDecorationsCollection();
  const draw = () => {
    const { view, position } = useDebug.getState();
    const model = editor.getModel();
    if (!model || !view.available) { marks.clear(); return; }
    const file = model.uri.toString();
    const matches = (path: string) => monaco.Uri.file(path).toString() === file;
    const range = (line: number) => new monaco.Range(line, 1, line, 1);
    const rows: Monaco.editor.IModelDeltaDecoration[] = [];
    for (const point of view.points) {
      if (!matches(point.path) || point.line > model.getLineCount()) continue;
      const rejected = point.verified === false;
      rows.push({
        range: range(point.line),
        options: {
          glyphMarginClassName: 'forge-breakpoint' + (rejected ? ' unverified' : ''),
          glyphMarginHoverMessage: { value: rejected ? 'Punto sin verificar' : 'Quitar punto de interrupción (F9)' },
          overviewRuler: { color: '#EE2347', position: monaco.editor.OverviewRulerLane.Left },
        },
      });
    }
    if (position && matches(position.path) && position.line <= model.getLineCount()) rows.push({
      range: range(position.line),
      options: {
        isWholeLine: true, className: 'forge-debug-position', linesDecorationsClassName: 'forge-debug-arrow',
        overviewRuler: { color: '#FFD881', position: monaco.editor.OverviewRulerLane.Full },
      },
    });
    marks.set(rows);
  };
  const changes = useDebug.subscribe((state, previous) => {
    if (state.position !== previous.position || state.view.points !== previous.view.points ||
        state.view.available !== previous.view.available) draw();
  });
  const model = editor.onDidChangeModel(draw);
  const mouse = editor.onMouseDown(event => {
    if (!event.event.leftButton || event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        !event.target.position || !useDebug.getState().view.available) return;
    const uri = editor.getModel()?.uri;
    if (uri?.scheme === 'file') void toggleBreakpoint(uri.fsPath, event.target.position.lineNumber);
  });
  editor.onDidDispose(() => { changes(); model.dispose(); mouse.dispose(); });
  draw();
}
