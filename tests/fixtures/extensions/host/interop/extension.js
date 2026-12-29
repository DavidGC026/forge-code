const api = require('vscode');

exports.activate = async context => {
  const self = api.extensions.getExtension('Forge-Tests.Interop');
  const optional = api.extensions.getExtension('forge-tests.optional');
  if (optional) await optional.activate();
  const peer = api.extensions.getExtension('forge-tests.module');
  const tools = await peer.activate();
  let chordCount = 0;
  const saved = [];
  const changes = [];
  const operations = [];
  const tabs = api.window.tabGroups;
  const collection = context.environmentVariableCollection;
  collection.replace('FORGE_FIXTURE', 'uno');
  context.subscriptions.push(
    api.commands.registerCommand('fixture.interop.chord', read => read ? chordCount : ++chordCount),
    api.workspace.onWillSaveTextDocument(event => {
      if (event.reason !== api.TextDocumentSaveReason.Manual || event.document.getText() !== 'editado') return;
      saved.push('antes');
      event.waitUntil(Promise.resolve([api.TextEdit.insert(new api.Position(0, 7), '!')]));
    }),
    api.workspace.onDidSaveTextDocument(doc => saved.push(doc.getText())),
    api.commands.registerCommand('fixture.interop.save', async () => {
      const success = await api.window.activeTextEditor.document.save();
      return { success, saved };
    }),
    api.workspace.onWillCreateFiles(event => {
      event.waitUntil(Promise.resolve().then(() => { operations.push('creating ' + event.files[0].path.split('/').pop()); }));
    }),
    api.workspace.onDidCreateFiles(event => operations.push('created ' + event.files[0].path.split('/').pop())),
    api.workspace.onWillRenameFiles(() => operations.push('renaming')),
    api.workspace.onDidRenameFiles(({ files }) => operations.push('renamed ' + files[0].newUri.path.split('/').pop())),
    api.workspace.onWillDeleteFiles(() => operations.push('deleting')),
    api.workspace.onDidDeleteFiles(() => operations.push('deleted')),
    tabs.onDidChangeTabs(event => changes.push(event.opened.length, event.closed.length)),
    api.commands.registerCommand('fixture.interop.state', () => ({
      self: self === context.extension && self.isActive,
      optional: optional === undefined,
      installed: api.extensions.all.map(e => e.id).sort(),
      peer: peer.isActive && peer.exports === tools && tools.check(),
      tabs: tabs.activeTabGroup.tabs.map(t => [t.label, t.isDirty, t.isActive, t.input instanceof api.TabInputText]),
      changes, operations,
    })),
    api.commands.registerCommand('fixture.interop.close', () => tabs.close(tabs.activeTabGroup.activeTab)),
  );
  // A detached rejection must not take down the host or expose its reason.
  void Promise.resolve().then(() => { throw new Error('PRIVATE-TEST-REJECTION'); });
};
