'use strict';
module.exports = function register(vscode, events) {
  let order = 0;
  const controller = vscode.notebooks.createNotebookController('folio', 'forge.folio', 'Folio local',
    async cells => {
      events.push('run');
      for (const cell of cells) {
        const task = controller.createNotebookCellExecution(cell);
        task.executionOrder = ++order;
        task.start(Date.now());
        await task.clearOutput();
        const text = cell.document.getText();
        if (text === 'esperar') {
          await task.appendOutput(new vscode.NotebookCellOutput([vscode.NotebookCellOutputItem.stdout('En espera')]));
          await new Promise(resolve => task.token.onCancellationRequested(() => { events.push('cancel'); resolve(); }));
          task.end(undefined, Date.now());
          break;
        }
        const output = text === 'error'
          ? vscode.NotebookCellOutputItem.error(new Error('Fallo de ensayo'))
          : vscode.NotebookCellOutputItem.text('Resultado de ' + text);
        const detail = vscode.NotebookCellOutputItem.json({ text, steps: 4 }, 'application/x.folio+json');
        await task.replaceOutput(new vscode.NotebookCellOutput(text === 'error' ? [output] : [output, detail], { test: true }));
        task.end(text !== 'error', Date.now());
      }
    });
  controller.supportedLanguages = ['javascript'];
  controller.supportsExecutionOrder = true;
  controller.onDidChangeSelectedNotebooks(({ selected }) => events.push(selected ? 'selected' : 'unselected'));
  return controller;
};
