'use strict';
const vscode = require('vscode');

exports.activate = context => {
  const { workspace, window, languages, commands, Uri } = vscode;
  let ownerEvents = 0;
  const file = Uri.joinPath(workspace.workspaceFolders[0].uri, 'prueba.bin');
  const register = (command, run) => context.subscriptions.push(commands.registerCommand('fixture.web.' + command, run));
  context.subscriptions.push(workspace.onDidOpenTextDocument(() => ownerEvents++));
  context.subscriptions.push(languages.registerHoverProvider({ language: 'plaintext' }, {
    provideHover(document) { return new vscode.Hover('Navegador · ' + document.getText().trim()); },
  }));
  register('report', async () => {
    let filesystem = false, network = false;
    try { require('fs'); filesystem = true; } catch {}
    try { network = (await fetch('/index.html')).ok; } catch {}
    return {
      worker: self instanceof DedicatedWorkerGlobalScope, process: typeof process,
      buffer: typeof Buffer, document: typeof document, filesystem, network,
      id: context.extension.id, terminals: window.terminals.length, ownerEvents,
      previous: context.workspaceState.get('visits', 0), global: context.globalState.get('name', ''),
      active: window.activeTextEditor?.document.getText() ?? '',
      version: window.activeTextEditor?.document.version ?? 0,
    };
  });
  register('write', async () => {
    await workspace.fs.writeFile(file, Uint8Array.of(0, 37, 129, 255));
    await Promise.all([
      context.workspaceState.update('visits', context.workspaceState.get('visits', 0) + 1),
      context.globalState.update('name', 'Árbol'),
    ]);
    return true;
  });
  register('quit', () => { setTimeout(() => self.close(), 30); return true; });
  register('read', async () => [...await workspace.fs.readFile(file)]);
};
