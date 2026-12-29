const vscode = require('vscode');

module.exports = context => {
  const { languages, workspace, Range, Position, Uri, Location } = vscode;
  const selector = { scheme: 'file', language: 'plaintext', pattern: '**/origen.txt' };
  const occurrences = doc => [...doc.getText().matchAll(/destino/g)].map(m =>
    new Range(doc.positionAt(m.index), doc.positionAt(m.index + m[0].length)));
  const definition = () => new Location(Uri.joinPath(workspace.workspaceFolders[0].uri, 'definición final.txt'),
    new Range(1, 2, 1, 9));
  const local = doc => new Location(doc.uri, occurrences(doc)[0]);
  context.subscriptions.push(
    languages.registerRenameProvider(selector, {
      prepareRename(doc, position) {
        const range = occurrences(doc).find(match => match.contains(position));
        if (!range) throw new Error('Elige la palabra destino.');
        return { range, placeholder: doc.getText(range) };
      },
      async provideRenameEdits(doc, position, name, token) {
        if (!/^\w+$/.test(name)) throw new Error('Usa un identificador sin espacios.');
        const edit = new vscode.WorkspaceEdit();
        for (const range of occurrences(doc)) edit.replace(doc.uri, range, name);
        if (doc.getText().includes('proyecto')) {
          const target = definition();
          const text = Buffer.from(await workspace.fs.readFile(target.uri)).toString();
          if (token.isCancellationRequested || text.split('\n')[1] !== '  destino') return;
          edit.replace(target.uri, target.range, name);
        }
        return edit;
      },
    }),
    languages.registerDefinitionProvider(selector, { provideDefinition: definition }),
    languages.registerDeclarationProvider(selector, { provideDeclaration: local }),
    languages.registerImplementationProvider(selector, { provideImplementation: doc => {
      const target = definition();
      return [{ targetUri: target.uri, targetRange: new Range(1, 0, 1, 9),
        targetSelectionRange: target.range, originSelectionRange: local(doc).range }];
    } }),
    languages.registerTypeDefinitionProvider(selector, { provideTypeDefinition: local }),
    languages.registerReferenceProvider(selector, { provideReferences(doc, _pos, ctx) {
      const result = occurrences(doc).map(range => new Location(doc.uri, range));
      if (ctx.includeDeclaration) result.push(definition());
      return result;
    } }),
    languages.registerDocumentSymbolProvider(selector, { provideDocumentSymbols(doc) {
      const locations = occurrences(doc);
      if (!locations.length) return [];
      const section = new vscode.DocumentSymbol('Ejemplo local', 'Grupo', vscode.SymbolKind.Class,
        new Range(new Position(0, 0), doc.positionAt(doc.getText().length)), locations[0]);
      section.children = locations.map((range, index) => new vscode.DocumentSymbol(
        'Destino ' + (index + 1), 'Referencia', vscode.SymbolKind.Variable, range, range));
      return [section];
    } }),
    languages.registerDocumentHighlightProvider(selector, { provideDocumentHighlights: doc =>
      occurrences(doc).map(range => new vscode.DocumentHighlight(range, vscode.DocumentHighlightKind.Read)),
    }),
    languages.registerSelectionRangeProvider(selector, { provideSelectionRanges(doc, positions) {
      return positions.map(p => new vscode.SelectionRange(doc.getWordRangeAtPosition(p) || new Range(p, p),
        new vscode.SelectionRange(doc.lineAt(p.line).range)));
    } }),
    languages.registerFoldingRangeProvider(selector, {
      provideFoldingRanges: () => [new vscode.FoldingRange(0, 2, vscode.FoldingRangeKind.Region)],
    })
  );
};
