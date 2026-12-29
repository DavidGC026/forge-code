const api = require('vscode');
exports.activate = context => {
  const result = [];
  context.subscriptions.push(
    api.commands.registerCommand('fixture.menu.file', uri => { result.push(uri instanceof api.Uri ? uri.fsPath : 'invalid'); }),
    api.commands.registerCommand('fixture.menu.result', () => [...result]),
  );
};
