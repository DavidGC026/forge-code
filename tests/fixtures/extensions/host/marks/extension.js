const vscode = require('vscode');

exports.activate = context => {
  const { window, commands, Range, ThemeColor } = vscode;
  const history = [window.activeColorTheme.kind];
  context.subscriptions.push(
    window.onDidChangeActiveColorTheme(theme => history.push(theme.kind)),
    commands.registerCommand('fixture.marks.theme', () => ({ history, current: window.activeColorTheme.kind })),
  );
  const type = window.createTextEditorDecorationType({
    fontWeight: 'bold',
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    overviewRulerLane: vscode.OverviewRulerLane.Right,
    overviewRulerColor: new ThemeColor('editorWarning.foreground'),
    before: { contentText: '◆ ', color: '#d6b071' },
    after: { color: '#a2a7b3', fontStyle: 'italic', margin: '0 0 0 6px' },
    dark: { color: '#efc77e', backgroundColor: '#c5a57230' },
    light: { color: '#765112', backgroundColor: '#ffcc8033' },
  });
  const mark = editor => {
    if (!editor) return;
    const doc = editor.document;
    const ranges = [];
    for (let i = 0; i < doc.lineCount; i++) {
      const pos = doc.lineAt(i).text.indexOf('TODO');
      if (pos < 0) continue;
      ranges.push({
        range: new Range(i, pos, i, pos + 4),
        hoverMessage: new vscode.MarkdownString('**Tarea pendiente** · Revisar antes de publicar'),
        renderOptions: { after: { contentText: '· tarea ' + (ranges.length + 1) } },
      });
    }
    editor.setDecorations(type, ranges);
  };
  context.subscriptions.push(type, window.onDidChangeActiveTextEditor(mark),
    commands.registerCommand('fixture.marks.dispose', () => type.dispose()),
    commands.registerCommand('fixture.marks.update', () => mark(window.activeTextEditor)),
    commands.registerCommand('fixture.marks.clear', () => window.activeTextEditor?.setDecorations(type, [])));
  mark(window.activeTextEditor);
};
