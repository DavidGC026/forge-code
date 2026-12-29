'use strict';
const vscode = require('vscode');
const { workspace, window, Uri, RelativePattern } = vscode;
const uri = Uri.parse('memlab:/proyecto/saludo.txt');

exports.activate = context => {
  const changes = [];
  const added = [];
  const watch = workspace.createFileSystemWatcher(new RelativePattern(Uri.parse('memlab:/proyecto'), '**/*.txt'));
  const register = (id, run) => vscode.commands.registerCommand('fixture.mount.' + id, run);
  context.subscriptions.push(
    watch,
    watch.onDidChange(item => changes.push(item.path)),
    workspace.onDidChangeWorkspaceFolders(diff => added.push([diff.added.length, diff.removed.length])),
    register('inspect', () => ({
      schemes: workspace.workspaceFolders.map(folder => folder.uri.scheme),
      added, changes, writable: workspace.fs.isWritableFileSystem(uri.scheme) ?? null,
    })),
    register('read', async () => {
      const folder = workspace.getWorkspaceFolder(uri);
      const hits = await workspace.findFiles(new RelativePattern(folder, '**/*.txt'));
      let denied = false;
      try { await workspace.fs.readFile(Uri.parse('memlab:/secreto.txt')); }
      catch (e) { denied = e instanceof vscode.FileSystemError && e.code === 'NoPermissions'; }
      return {
        text: new TextDecoder().decode(await workspace.fs.readFile(uri)),
        folder: folder.name, relative: workspace.asRelativePath(uri), index: folder.index, denied,
        files: hits.map(item => workspace.asRelativePath(item, false)).sort(),
      };
    }),
    register('write', async text => {
      try { await workspace.fs.writeFile(uri, new TextEncoder().encode(text)); return true; }
      catch (e) { return e.code; }
    }),
    register('open', async () => {
      const doc = await workspace.openTextDocument(uri);
      const editor = await window.showTextDocument(doc);
      return { same: editor.document === doc, value: doc.getText() };
    }),
    register('edit', async text => {
      const document = await workspace.openTextDocument(uri);
      const edit = new vscode.WorkspaceEdit();
      edit.insert(uri, new vscode.Position(0, 0), text);
      if (!await workspace.applyEdit(edit)) return false;
      return document.save();
    }),
  );
};
