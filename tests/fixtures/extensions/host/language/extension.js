const vscode = require('vscode');

exports.activate = context => {
  require('./primary')(context);
  require('./actions')(context);
  require('./navigation')(context);
  require('./details')(context);
  const { languages, workspace, commands } = vscode;
  const collection = languages.createDiagnosticCollection('forge-review');
  function inspect(doc) {
    const start = doc.getText().indexOf('FIXME');
    if (start < 0) return collection.delete(doc.uri);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(doc.positionAt(start), doc.positionAt(start + 5)),
      'Revisa esta marca pendiente', vscode.DiagnosticSeverity.Warning,
    );
    diagnostic.source = 'Revisión local';
    diagnostic.code = 'FIXME';
    collection.set(doc.uri, [diagnostic]);
  }
  workspace.textDocuments.forEach(inspect);
  context.subscriptions.push(collection,
    workspace.onDidOpenTextDocument(inspect),
    workspace.onDidChangeTextDocument(change => inspect(change.document)),
    workspace.onDidCloseTextDocument(doc => collection.delete(doc.uri)),
    commands.registerCommand('fixture.diagnostics', () => languages.getDiagnostics().length)
  );
};
