const vscode = require('vscode');

exports.activate = context => {
  context.subscriptions.push(
    vscode.commands.registerCommand('fixture.editFile', async (filename, preserveFocus = false, save = true) => {
      const editor = await vscode.window.showTextDocument(vscode.Uri.file(filename), { preserveFocus });
      const document = editor.document;
      const edited = await editor.edit(change => change.insert(new vscode.Position(0, 0), 'edited '));
      const saved = save && edited ? await document.save() : false;
      return { edited, saved, dirty: document.isDirty, version: document.version,
        active: vscode.window.activeTextEditor === editor };
    }),
    vscode.commands.registerCommand('fixture.saveDirty', () => vscode.workspace.saveAll())
  );
};
