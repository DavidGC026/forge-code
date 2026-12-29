const { commands, workspace, window } = require('vscode');

exports.activate = context => {
  let count = 0;
  context.subscriptions.push(
    commands.registerCommand('fixture.windows.report', () => ({
      root: workspace.workspaceFolders?.[0]?.uri.fsPath,
      trusted: workspace.isTrusted,
      texts: workspace.textDocuments.map(doc => doc.getText()),
      count: ++count,
    })),
    commands.registerCommand('fixture.windows.message', text => window.showInformationMessage(text, 'Listo')),
  );
};
