const vscode = require('vscode');

module.exports = context => {
  const { languages, commands, CodeAction, CodeActionKind, CodeLens, Range, WorkspaceEdit } = vscode;
  const change = new vscode.EventEmitter();
  let runs = 0;
  context.subscriptions.push(change,
    commands.registerCommand('fixture.review', payload => {
      runs += payload.increment();
      change.fire();
    }),
    commands.registerCommand('fixture.reviewCount', () => runs),
    languages.registerCodeLensProvider('plaintext', {
      onDidChangeCodeLenses: change.event,
      provideCodeLenses(doc) {
        return doc.getText().includes('FIXME') ? [new CodeLens(new Range(0, 0, 0, 0))] : [];
      },
      resolveCodeLens(lens) {
        lens.command = { command: 'fixture.review', title: 'Revisiones ' + runs, arguments: [{ increment: () => 1 }] };
        return lens;
      },
    }),
    languages.registerCodeActionsProvider('plaintext', {
      provideCodeActions(doc, range, context) {
        const warning = context.diagnostics.find(d => d.code === 'FIXME');
        if (!warning) return [];
        const action = new CodeAction('Marcar como revisado', CodeActionKind.QuickFix);
        action.diagnostics = [warning];
        action.isPreferred = true;
        action.resource = doc.uri;
        return [action];
      },
      resolveCodeAction(action) {
        action.edit = new WorkspaceEdit();
        action.edit.replace(action.resource, action.diagnostics[0].range, 'HECHO');
        return action;
      },
    }, { providedCodeActionKinds: [CodeActionKind.QuickFix] }),
  );
};
