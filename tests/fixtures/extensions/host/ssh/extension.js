'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

exports.activate = context => {
  const { commands, workspace, languages, window, Uri } = vscode;
  const folder = workspace.workspaceFolders[0];
  const register = (id, run) => context.subscriptions.push(commands.registerCommand('fixture.ssh.' + id, run));
  console.log('La salida ordinaria no forma parte del protocolo.');
  context.subscriptions.push(languages.registerHoverProvider({ language: 'plaintext', scheme: 'file' }, {
    provideHover(document) { return new vscode.Hover('SSH · ' + document.getText().trim()); },
  }));
  register('report', async () => {
    const file = path.join(folder.uri.fsPath, 'archivo.txt');
    const api = await workspace.fs.readFile(Uri.file(file));
    return {
      cwd: process.cwd(), root: workspace.rootPath, scheme: folder.uri.scheme,
      connected: !!process.env.SSH_CONNECTION, account: vscode.env.remoteName,
      active: window.activeTextEditor?.document.getText() ?? '',
      version: window.activeTextEditor?.document.version ?? 0,
      directory: context.extensionPath,
      disk: fs.readFileSync(file, 'utf8'), api: new TextDecoder().decode(api),
      tabSize: workspace.getConfiguration('editor').get('tabSize', null),
      spaces: workspace.getConfiguration('editor').get('insertSpaces', null),
      eol: workspace.getConfiguration('files').get('eol', null),
      count: context.workspaceState.get('writes', 0),
      matches: (await workspace.findFiles('*.txt')).map(uri => path.basename(uri.fsPath)).sort(),
    };
  });
  register('write', async () => {
    await workspace.fs.writeFile(Uri.joinPath(folder.uri, 'escrito-por-ssh.bin'), Uint8Array.of(65, 0, 213, 255));
    await context.workspaceState.update('writes', context.workspaceState.get('writes', 0) + 1);
    return true;
  });
  register('edit', async () => {
    const doc = await workspace.openTextDocument(Uri.joinPath(folder.uri, 'archivo.txt'));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(0, 0), 'SSH · ');
    return await workspace.applyEdit(edit) && await doc.save();
  });
};
