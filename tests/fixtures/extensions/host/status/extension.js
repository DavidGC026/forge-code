const vscode = require('vscode');

exports.activate = context => {
  const status = vscode.window.createStatusBarItem('reports', vscode.StatusBarAlignment.Left, 25);
  const language = vscode.languages.createLanguageStatusItem('plain', 'plaintext');
  const localArgument = { number: 0, next() { return ++this.number; } };
  context.subscriptions.push(status, language,
    vscode.commands.registerCommand('fixture.status', value => {
      status.text = '$(check) Revisado ' + value.next();
      vscode.window.setStatusBarMessage('Revisión completada', 1500);
    })
  );
  status.name = 'Informes';
  status.text = '$(check) Revisar';
  status.command = { title: 'Revisar', command: 'fixture.status', arguments: [localArgument] };
  status.show();
  language.name = 'Tipo de texto';
  language.text = 'Texto simple';
  language.detail = 'Indicador para archivos de texto';
};
