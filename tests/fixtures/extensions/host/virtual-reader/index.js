const { Uri, commands, workspace } = require('vscode');

exports.activate = context => {
  const uri = Uri.parse('report://forge/An%C3%A1lisis%20100%25.md?vista=1#cambios');
  context.subscriptions.push(commands.registerCommand('fixture.virtual.read', async () => {
    const document = await workspace.openTextDocument(uri);
    return { text: document.getText(), language: document.languageId };
  }));
};
