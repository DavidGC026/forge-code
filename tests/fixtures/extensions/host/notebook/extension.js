'use strict';
const vscode = require('vscode');
const { serializer } = require('./serializer');
exports.activate = context => {
  const { workspace, window } = vscode;
  const events = [];
  const channel = vscode.notebooks.createRendererMessaging('forge.folio.result');
  const command = (name, handler) => vscode.commands.registerCommand('fixture.book.' + name, handler);
  context.subscriptions.push(
    require('./controller')(vscode, events),
    channel.onDidReceiveMessage(async ({ editor, message }) => {
      events.push(message);
      if (message.kind === 'ready') await channel.postMessage({ answer: editor.notebook.cellCount }, editor);
    }),
    workspace.registerNotebookSerializer('forge.folio', serializer(vscode)),
    workspace.onDidOpenNotebookDocument(() => events.push('open')),
    workspace.onDidChangeNotebookDocument(() => events.push('change')),
    workspace.onDidSaveNotebookDocument(() => events.push('save')),
    workspace.onDidCloseNotebookDocument(() => events.push('close')),
    window.onDidChangeNotebookEditorSelection(e => events.push('selection-' + e.selections[0].start)),
    command('report', () => ({
      events, active: window.activeNotebookEditor?.selection.start ?? null,
      seen: window.visibleNotebookEditors.length,
      books: workspace.notebookDocuments.map(book => ({
        type: book.notebookType, version: book.version, dirty: book.isDirty,
        cells: book.getCells().map(cell => cell.document.getText()),
      })),
    })),
    command('save', () => window.activeNotebookEditor?.notebook.save()),
    command('select', index => {
      window.activeNotebookEditor.selection = new vscode.NotebookRange(index, index + 1);
      return true;
    }),
    command('open', async file => {
      const book = await workspace.openNotebookDocument(vscode.Uri.file(file));
      return (await window.showNotebookDocument(book)).notebook === book;
    }),
  );
};
