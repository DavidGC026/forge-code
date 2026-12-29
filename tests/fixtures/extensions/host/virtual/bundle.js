const vscode = require('vscode');
const { workspace, window, Uri } = vscode;

exports.activate = context => {
  const uri = Uri.from({ scheme: 'report', authority: 'forge', path: '/Análisis 100%.md', query: 'vista=1', fragment: 'cambios' });
  let serial = 1, document;
  const changes = new vscode.EventEmitter();
  const provider = workspace.registerTextDocumentContentProvider(uri.scheme, {
    onDidChange: changes.event,
    provideTextDocumentContent(target) {
      return ['# Informe ' + serial, target.path, target.query, target.fragment].join('\n');
    },
  });
  const register = (name, run) => vscode.commands.registerCommand('fixture.virtual.' + name, run);
  context.subscriptions.push(
    provider, changes,
    register('show', async () => {
      document = await workspace.openTextDocument(uri);
      const editor = await window.showTextDocument(document);
      const edit = new vscode.WorkspaceEdit();
      edit.insert(uri, new vscode.Position(0, 0), 'cambio');
      let edited = false, wrote = false;
      try { edited = await workspace.applyEdit(edit); } catch {}
      try { await workspace.fs.writeFile(uri, new Uint8Array(0)); wrote = true; } catch {}
      return { same: editor.document === document, edited, wrote, scheme: document.uri.scheme };
    }),
    register('next', () => { serial++; changes.fire(uri); return serial; }),
    register('state', () => ({ closed: document.isClosed, text: document.getText(), dirty: document.isDirty,
      editor: window.activeTextEditor?.document === document })),
    register('dispose', () => { provider.dispose(); return true; }),
  );
};
