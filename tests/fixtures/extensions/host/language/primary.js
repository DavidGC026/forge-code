const vscode = require('vscode');

module.exports = context => {
  const { languages, commands, Range, TextEdit } = vscode;
  const selector = [{ scheme: 'file', language: 'plaintext' }, { language: 'typescript', pattern: '**/*.ts' }];
  let cancellations = 0;
  context.subscriptions.push(
    commands.registerCommand('fixture.cancellations', () => cancellations),
    languages.registerHoverProvider(selector, {
      async provideHover(document, position, token) {
        if (document.getText().includes('WAIT')) {
          await new Promise(resolve => {
            const timer = setTimeout(resolve, 1500);
            token.onCancellationRequested(() => { clearTimeout(timer); cancellations++; resolve(); });
          });
        }
        return new vscode.Hover(new vscode.MarkdownString('**Ayuda de Forge** · ' + document.version),
          document.getWordRangeAtPosition(position));
      },
    }),
    languages.registerCompletionItemProvider(selector, {
      provideCompletionItems() {
        const item = new vscode.CompletionItem('forgeSuma', vscode.CompletionItemKind.Function);
        item.detail = 'Suma dos números';
        item.insertText = new vscode.SnippetString('forgeSuma(').appendPlaceholder('a').appendText(', ').appendPlaceholder('b').appendText(')');
        return new vscode.CompletionList([item]);
      },
    }, '.'),
    languages.registerSignatureHelpProvider(selector, {
      provideSignatureHelp() {
        const help = new vscode.SignatureHelp();
        const signature = new vscode.SignatureInformation('forgeSuma(a, b)', 'Suma dos números');
        signature.parameters.push(new vscode.ParameterInformation('a'), new vscode.ParameterInformation('b'));
        help.signatures = [signature];
        return help;
      },
    }, '(', ','),
    languages.registerDocumentFormattingEditProvider('plaintext', {
      provideDocumentFormattingEdits(doc, options) {
        const text = doc.getText();
        const formatted = text.replace(/[ \t]+$/gm, '').replace(/\s*=\s*/g, ' = ');
        return [TextEdit.replace(new Range(doc.positionAt(0), doc.positionAt(text.length)), formatted)];
      },
    }),
    languages.registerDocumentRangeFormattingEditProvider('plaintext', {
      provideDocumentRangeFormattingEdits(doc, range) {
        return [TextEdit.replace(range, doc.getText(range).toUpperCase())];
      },
    }),
    languages.registerOnTypeFormattingEditProvider('plaintext', {
      provideOnTypeFormattingEdits(_doc, position) { return [TextEdit.insert(position, ' ')]; },
    }, ';')
  );
};
