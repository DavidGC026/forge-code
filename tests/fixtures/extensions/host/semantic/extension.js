const vscode = require('vscode');
exports.activate = context => {
  context.subscriptions.push(vscode.languages.registerHoverProvider('mirador', {
    provideHover(doc) { return new vscode.Hover('Lenguaje activo · ' + doc.languageId); },
  }));
};
