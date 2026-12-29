const vscode = require('vscode');
exports.activate = context => {
  let copied;
  const events = [];
  context.subscriptions.push(vscode.commands.registerCommand('fixture.paste.events', () => events));
  const kind = vscode.DocumentDropOrPasteEditKind.Text.append('test');
  const type = 'application/vnd.forge-test';
  context.subscriptions.push(vscode.languages.registerDocumentPasteEditProvider('plaintext', {
    async prepareDocumentPaste(_doc, _ranges, data) {
      events.push('copy');
      copied = await data.get('text/plain').asString();
      data.set(type, new vscode.DataTransferItem({ label: 'copiado' }));
    },
    async provideDocumentPasteEdits(doc, ranges, data) {
      events.push('paste');
      const value = await data.get('text/plain').asString();
      if (value !== copied || value !== 'código' || ranges.length !== 1) return;
      const item = new vscode.DocumentPasteEdit(value, 'Pegar en mayúsculas', kind);
      item.label = data.get(type)?.value.label;
      if (item.label) events.push('metadata');
      item.uri = doc.uri;
      return [item];
    },
    resolveDocumentPasteEdit(item) {
      events.push('resolve');
      item.insertText = item.insertText.toUpperCase();
      item.additionalEdit = new vscode.WorkspaceEdit();
      item.additionalEdit.insert(item.uri, new vscode.Position(0, 0), item.label + ' · ');
      return item;
    },
  }, { providedPasteEditKinds: [kind], copyMimeTypes: [type], pasteMimeTypes: ['text/plain', type] }));
};
