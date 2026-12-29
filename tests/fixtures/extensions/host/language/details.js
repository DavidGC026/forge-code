const vscode = require('vscode');

module.exports = context => {
  const { languages, workspace, Uri, Range } = vscode;
  const selector = { scheme: 'file', language: 'plaintext', pattern: '**/detalles.txt' };
  const changed = new vscode.EventEmitter();
  context.subscriptions.push(changed,
    vscode.commands.registerCommand('forge.language.refreshHints', () => changed.fire()),
    languages.registerDocumentLinkProvider(selector, {
      provideDocumentLinks() {
        const local = new vscode.DocumentLink(new Range(0, 0, 0, 4));
        local.tooltip = 'Abrir la definición local';
        const web = new vscode.DocumentLink(new Range(0, 5, 0, 8), Uri.parse('https://example.invalid/guia'));
        return [local, web, new vscode.DocumentLink(new Range(0, 9, 0, 16), Uri.parse('command:invalid'))];
      },
      resolveDocumentLink(link) {
        link.target = Uri.joinPath(workspace.workspaceFolders[0].uri, 'definición final.txt').with({ fragment: 'L2:3' });
        return link;
      },
    }),
    languages.registerColorProvider(selector, {
      provideDocumentColors(doc) {
        return doc.lineAt(1).text.includes('carmín') ? [new vscode.ColorInformation(
          new Range(1, 6, 1, 12), new vscode.Color(224 / 255, 90 / 255, 104 / 255, 1))] : [];
      },
      provideColorPresentations(color, ctx) {
        const hex = '#' + [color.red, color.green, color.blue]
          .map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
        const item = new vscode.ColorPresentation(hex);
        item.textEdit = vscode.TextEdit.replace(ctx.range, hex);
        return [item];
      },
    }),
    languages.registerInlayHintsProvider(selector, {
      onDidChangeInlayHints: changed.event,
      provideInlayHints(doc, range) {
        const at = new vscode.Position(2, 6);
        if (!range.contains(at) || doc.lineAt(2).text !== 'total(3)') return [];
        const part = new vscode.InlayHintLabelPart('cantidad:');
        const hint = new vscode.InlayHint(at, [part], vscode.InlayHintKind.Parameter);
        hint.paddingRight = true;
        return [hint];
      },
      resolveInlayHint(hint) {
        hint.tooltip = new vscode.MarkdownString('Cantidad de **elementos**');
        hint.textEdits = [vscode.TextEdit.insert(hint.position, 'cantidad: ')];
        return hint;
      },
    }),
    languages.registerLinkedEditingRangeProvider(selector, {
      provideLinkedEditingRanges(doc, pos) {
        if (pos.line !== 3) return;
        const ranges = [...doc.lineAt(3).text.matchAll(/<\/?(\w+)>/g)].map(m =>
          new Range(3, m.index + m[0].indexOf(m[1]), 3, m.index + m[0].length - 1));
        return new vscode.LinkedEditingRanges(ranges);
      },
    })
  );
};
