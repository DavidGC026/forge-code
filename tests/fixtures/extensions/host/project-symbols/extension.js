const vscode = require('vscode');

exports.activate = context => {
  const { languages, Uri, Range, CallHierarchyItem, TypeHierarchyItem } = vscode;
  const file = name => Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, name + '.txt');
  const range = new Range(1, 2, 1, 9);
  const start = new CallHierarchyItem(5, 'iniciar', 'Servicio', file('origen'), range, range);
  const caller = new CallHierarchyItem(5, 'llamante', 'Servicio', file('destino'), range, range);
  const callee = new CallHierarchyItem(5, 'destino', 'Servicio', file('destino'), range, range);
  const base = new TypeHierarchyItem(4, 'Base', 'Proyecto', file('origen'), range, range);
  const sub = new TypeHierarchyItem(4, 'Derivada', 'Proyecto', file('destino'), range, range);
  const sym = { name: 'iniciar', kind: 5, location: { uri: file('origen') } };
  context.subscriptions.push(
    languages.registerWorkspaceSymbolProvider({
      provideWorkspaceSymbols: () => [sym],
      resolveWorkspaceSymbol: original => original === sym ? { ...sym, location: new vscode.Location(file('origen'), range) } : null,
    }),
    languages.registerCallHierarchyProvider('plaintext', {
      prepareCallHierarchy: () => start,
      provideCallHierarchyIncomingCalls: item => item === start ? [new vscode.CallHierarchyIncomingCall(caller, [range])]
        : [new vscode.CallHierarchyIncomingCall(start, [range])],
      provideCallHierarchyOutgoingCalls: () => [new vscode.CallHierarchyOutgoingCall(callee, [range, range])],
    }),
    languages.registerTypeHierarchyProvider('plaintext', {
      prepareTypeHierarchy: () => sub, provideTypeHierarchySupertypes: () => [base],
      provideTypeHierarchySubtypes: () => [sub],
    })
  );
};
